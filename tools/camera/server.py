"""
Camera tracker for the eye.

OpenCV finds the people (faces) in front of the camera, picks one, and streams
where the eye should look over WebSocket, in the same JSON the display already
accepts from the ESP32 bridge. Nobody there -> it sends the center.

    tools/camera/.venv/bin/python tools/camera/server.py            # auto-picks the USB camera
    tools/camera/.venv/bin/python tools/camera/server.py --list     # list cameras

Endpoints (default port 8787):
    ws://HOST:8787/            gaze stream, ~30 Hz:
                               {"x": -1..1, "y": -1..1, "present": bool, "count": n, "size": 0..1,
                                "wave": bool, "looking": bool, "phone": bool,
                                "faces": n, "persons": n, "eyesClosed": bool, "blink": 0..1|null,
                                "touch": bool, "cameraOk": bool, "personId": n|null,
                                "middleFinger": bool}
                               personId = who the followed face is (people.py), null if unknown
                               touch = the Adafruit touch sensor (USB serial, touch_serial.py)
                               wave = the followed person is waving; looking = a face is
                               turned toward the camera (head pose from the face landmarks)
    http://HOST:8787/          status page with the annotated live preview
    http://HOST:8787/stream.mjpg   annotated preview (MJPEG), used by the dashboard
    http://HOST:8787/face.jpg      crop of the followed face (retina, Reveal); 204 if nobody
    http://HOST:8787/people.json   the people met (memory only, no photos);
                                   POST /people/clear forgets everyone
    http://HOST:8787/status.json

Privacy: frames are processed in memory and never written to disk. The preview
is only served on localhost unless you pass --host 0.0.0.0.
"""
import argparse
import asyncio
import glob
import json
import math
import os
import sys
import threading
import time

import cv2
import numpy as np
from aiohttp import WSMsgType, web

from wave_detect import WaveDetector
from object_detect import CELL_PHONE, MODEL as OBJECT_MODEL, PERSON, ObjectDetector
import eyes_detect
import hands_detect
from touch_serial import TouchSerial
import people as people_mod

HERE = os.path.dirname(os.path.abspath(__file__))
YUNET = os.path.join(HERE, "models", "face_detection_yunet_2023mar.onnx")


# ------------------------------------------------------------------ cameras
WINDOWS = sys.platform.startswith("win")


def list_cameras():
    """[(camera, name)] — /dev/videoN on Linux (named), indices elsewhere."""
    if WINDOWS or sys.platform == "darwin":
        # No portable way to name cameras without extra packages: probe the
        # first indices. Windows: DirectShow (opens faster than the default).
        cams = []
        for i in range(6):
            cap = cv2.VideoCapture(i, cv2.CAP_DSHOW) if WINDOWS else cv2.VideoCapture(i)
            if cap.isOpened():
                w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
                cams.append((i, f"camera {i} ({w}x{h})"))
            cap.release()
        return cams
    cams = []
    for dev in sorted(glob.glob("/sys/class/video4linux/video*")):
        try:
            name = open(os.path.join(dev, "name")).read().strip()
            index = int(open(os.path.join(dev, "index")).read().strip())
        except OSError:
            continue
        if index == 0:  # index 1+ are metadata nodes of the same camera
            cams.append(("/dev/" + os.path.basename(dev), name))
    return cams


def pick_camera(arg):
    if arg != "auto":
        return int(arg) if arg.isdigit() else arg
    cams = list_cameras()
    if WINDOWS or sys.platform == "darwin":
        # Unnamed: on a laptop, camera 0 is the built-in one and a USB camera
        # comes after it. On a desktop with only the USB camera, it is 0.
        return cams[-1][0] if cams else 0
    external = [c for c in cams if "integrated" not in c[1].lower()]
    return (external or cams or [(0, "default")])[0][0]


# ------------------------------------------------------------------ detector
# Without a face, a person's box width x this = the face size they'd have
# (measured: a face is ~30 % of the person box's width).
PERSON_FACE = 0.3
# Default range_k: a ~16 cm face seen by a ~70° wide camera (typical webcam).
DEFAULT_RANGE_K = round(0.16 / (2 * math.tan(math.radians(70) / 2)), 4)


class FaceDetector:
    """YuNet (OpenCV DNN) if the model is present, else the bundled Haar cascade."""

    def __init__(self, min_score):
        self.yunet = None
        if os.path.exists(YUNET):
            self.yunet = cv2.FaceDetectorYN.create(YUNET, "", (320, 240), min_score, 0.3, 50)
            self.name = "YuNet"
        else:
            path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
            self.haar = cv2.CascadeClassifier(path)
            self.name = "Haar (YuNet model missing)"

    def detect(self, frame):
        """List of (x, y, w, h, score, landmarks) in pixels. landmarks: 5 (x, y)
        points (right eye, left eye, nose, right and left mouth corner) or None."""
        h, w = frame.shape[:2]
        if self.yunet is not None:
            self.yunet.setInputSize((w, h))
            _, faces = self.yunet.detect(frame)
            if faces is None:
                return []
            # + the raw row: SFace (people.py) aligns faces with it
            return [(f[0], f[1], f[2], f[3], float(f[14]), f[4:14].reshape(5, 2), f[:15]) for f in faces]
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        found = self.haar.detectMultiScale(gray, 1.15, 5, minSize=(40, 40))
        return [(x, y, fw, fh, 1.0, None, None) for (x, y, fw, fh) in found]


def head_pose(lm):
    """Rough head direction from YuNet's 5 landmarks, no 3D model needed.
    yaw: nose offset from the eyes' midpoint, in eye distances (0 = facing the
    camera, about +-0.5 = turned ~45 deg). pitch: where the nose sits between the
    eye line (0) and the mouth line (1); ~0.5 when facing, lower = looking up,
    higher = looking down. Returns (yaw, pitch) or None without landmarks."""
    if lm is None:
        return None
    (rex, rey), (lex, ley), (nx, ny), (rmx, rmy), (lmx, lmy) = lm
    eye_dist = max(abs(lex - rex), 1e-3)
    eye_y, mouth_y = (rey + ley) / 2, (rmy + lmy) / 2
    yaw = (nx - (rex + lex) / 2) / eye_dist
    pitch = (ny - eye_y) / max(mouth_y - eye_y, 1e-3)
    return float(yaw), float(pitch)


# ------------------------------------------------------------------ tracker
class Tracker:
    """Capture + detection in a thread; `state` and `jpeg` are read by the server."""

    def __init__(self, args):
        self.args = args
        self.lock = threading.Lock()
        self.state = {"x": 0.0, "y": 0.0, "present": False, "count": 0, "size": 0.0, "wave": False}
        self.jpeg = None
        self.want_preview = 0  # number of preview viewers
        self.fps = 0.0
        self.running = True
        self.camera = pick_camera(args.camera)
        self.detector = FaceDetector(args.min_score)
        self.missing = {}  # detector -> why it isn't running (shown in the dashboard)
        # Touch sensor (Adafruit over USB serial), sent with every message.
        self.touch = TouchSerial(args.touch_port, args.touch_baud) if args.touch_port != "none" else TouchSerial("none")
        if args.touch_port != "none":
            self.touch.start()
        self.target = None  # (cx, cy, w) in 0..1 of the followed face
        self.last_seen = 0.0
        self.smooth = np.array([0.0, 0.0])
        self.wave = WaveDetector() if args.wave else None
        self.poses = []
        self.face_jpeg, self.face_t, self.want_face_t = None, 0.0, 0.0
        # People + phones (NanoDet) run in their own thread on the latest frame:
        # ~35 ms per frame would halve the face tracking rate otherwise.
        self.objects, self.objects_t = [], 0.0
        self.face_sizes = []  # (time, size) of the followed face, last second (distance calibration)
        self.rejected_phones = []  # (box, reason): phones the filters dropped, for the preview
        self.latest = None
        self.object_detector = None
        if args.objects and os.path.exists(OBJECT_MODEL):
            self.object_detector = ObjectDetector(score=min(args.person_score, args.phone_score))
        elif args.objects:
            self.missing["objects"] = "NanoDet model missing"
            print("[camera] NanoDet model missing: no person / phone detection (see README)")
        # Middle finger (MediaPipe hands, optional), on each person's upper body.
        self.hands, self.finger_t = None, 0.0
        if args.hands:
            ok, why = hands_detect.available()
            if ok:
                self.hands = hands_detect.Hands()
            else:
                self.missing["hands"] = why
                print(f"[camera] no hand detection: {why} (see requirements-eyes.txt)")
        # Memory of the people met (SFace identities, in memory only).
        self.people = people_mod.People() if args.people and people_mod.available() else None
        if args.people and self.people is None:
            self.missing["people"] = "SFace model missing"
            print("[camera] SFace model missing: no memory of people (see README)")
        self.person_id, self.person_t = None, 0.0
        # Closed eyes (MediaPipe, optional), measured on the followed face.
        self.eyes, self.eyes_score, self.eyes_t = None, None, 0.0
        if args.eyes:
            ok, why = eyes_detect.available()
            if ok:
                self.eyes = eyes_detect.EyeState()
            else:
                self.missing["eyes"] = why
                print(f"[camera] no closed-eye detection: {why} (see requirements-eyes.txt)")

    def start(self):
        threading.Thread(target=self.run, daemon=True).start()
        if self.object_detector is not None or self.eyes is not None or self.people is not None or self.hands is not None:
            threading.Thread(target=self.run_objects, daemon=True).start()

    def run_objects(self):
        """Detect people and phones on the most recent frame, as fast as it goes."""
        last = None
        while self.running:
            latest = self.latest
            if latest is None or latest is last:
                time.sleep(0.005)
                continue
            last = latest
            frame, face, faces, target = latest
            if self.object_detector is not None:
                found = self.object_detector.detect(frame)
                a = self.args
                found = [o for o in found if o[1] >= (a.person_score if o[0] == PERSON else a.phone_score)]
                fw = frame.shape[1]
                everyone = [o for o in found if o[0] == PERSON]
                persons = [o for o in everyone if self.distance(o[4] / fw * PERSON_FACE) <= a.max_distance]
                found = [o for o in found if o[0] != PERSON] + persons  # phones are kept only on these (filter_phones)
                found += self.phones_near_people(frame, persons)
                finger = False
                # Hands: only on people in range (with nobody detected at all,
                # the whole frame, as before; with only far people, none).
                if self.hands is not None and (persons or not everyone):
                    finger = self.hands.detect(frame, persons)
                elif self.hands is not None:
                    self.hands.last_hands = []
                phones, rejected = self.filter_phones([o for o in found if o[0] == CELL_PHONE], persons, frame.shape)
                with self.lock:
                    self.objects, self.objects_t = persons + phones, time.time()
                    self.rejected_phones = rejected
                    if self.hands is not None and finger:
                        self.finger_t = time.time()
            if self.eyes is not None:
                score = self.eyes.measure(frame, face) if face is not None else None
                with self.lock:
                    self.eyes_score, self.eyes_t = score, time.time()
            if self.people is not None:
                self.identify(frame, faces, target)
            if self.hands is not None and self.object_detector is None:
                if self.hands.detect(frame, []):  # no person boxes: whole frame
                    with self.lock:
                        self.finger_t = time.time()

    def identify(self, frame, faces, target):
        """Who are the faces in view (people.py)? Remembers new people and
        keeps the followed person's id for the display. Up to 4 faces."""
        now = time.time()
        order = sorted(range(len(faces)), key=lambda i: -faces[i][2])[:4]
        for i in order:
            x, y, fw, fh, _score, lm, row = faces[i]
            if row is None:
                continue
            pid = self.people.observe(frame, row, (x, y, fw, fh), now)
            if i == target and pid is not None:
                with self.lock:
                    self.person_id, self.person_t = pid, now

    def phones_near_people(self, frame, persons):
        """Second pass for phones: on the full frame (shrunk to 416 px) a phone
        held 2 m away is a few pixels and NanoDet misses it. Look again in
        each person's upper body, cropped and enlarged (2 people max), and
        keep phones the full-frame pass didn't already find."""
        h, w = frame.shape[:2]
        out = []
        for _c, _s, x, y, pw, ph in sorted(persons, key=lambda o: -o[4] * o[5])[:2]:
            # Upper body, widened: a phone is held in front of the chest / face.
            cx, side = x + pw / 2, max(pw * 1.3, ph * 0.7)
            x0, y0 = int(max(0, cx - side / 2)), int(max(0, y - ph * 0.05))
            x1, y1 = int(min(w, cx + side / 2)), int(min(h, y0 + side))
            if x1 - x0 < 48 or y1 - y0 < 48:
                continue
            for cid, score, bx, by, bw, bh in self.object_detector.detect(
                frame[y0:y1, x0:x1], classes=(CELL_PHONE,), score=self.args.phone_crop_score
            ):
                out.append((cid, score, x0 + bx, y0 + by, bw, bh))
        return out

    def filter_phones(self, phones, persons, shape):
        """Keep only phones someone is holding up. Returns (kept, rejected)
        as (box, reason) for the preview.
          1. on a person: the phone's centre is inside a person's box (a bit
             wider, for an arm held out). Frames, screens and boxes on a
             table are rejected.
          2. (switch phone_hand) a hand touches it: a MediaPipe hand point
             is in the phone's box, enlarged by half its size. Without
             MediaPipe the switch does nothing.
          3. held up: in the top 60 % of the person (chest to face), not
             carried at the waist. A box cut by the bottom of the image
             (person close to the camera) only shows the upper body: any
             height counts."""
        h = shape[0]
        a = self.args
        hands = [pts for pts, _flag in self.hands.last_hands] if self.hands is not None else None
        kept, rejected = [], []
        for ph in phones:
            _c, _s, x, y, bw, bh = ph
            cx, cy = x + bw / 2, y + bh / 2
            if a.phone_anywhere:
                kept.append(ph)
                continue
            why = "no person"
            for _pc, _ps, px, py, pw, phh in persons:
                if not (px - pw * 0.25 <= cx <= px + pw * 1.25 and py - phh * 0.1 <= cy <= py + phh):
                    continue
                cut = py + phh >= h * 0.97
                if not cut and cy > py + phh * 0.6:
                    why = "too low"
                    continue
                why = None
                break
            if why is None and a.phone_hand >= 0.5 and hands is not None:
                m = max(bw, bh) * 0.5
                near = any(x - m <= hx <= x + bw + m and y - m <= hy <= y + bh + m for pts in hands for hx, hy in pts)
                if not near:
                    why = "no hand"
            if why is None:
                kept.append(ph)
            else:
                rejected.append((ph, why))
        return kept, rejected

    def person_target(self, persons, w, h):
        """No face: follow the biggest person, aiming where the head should be.
        size ~ what their face width would be (measured: ~30 % of the person box),
        so the eye's "near" threshold means the same thing for both."""
        _, _, x, y, pw, ph = max(persons, key=lambda o: o[4] * o[5])
        return ((x + pw / 2) / w, (y + ph * 0.1) / h, pw / w * PERSON_FACE)

    def open(self):
        if isinstance(self.camera, str):
            cap = cv2.VideoCapture(self.camera, cv2.CAP_V4L2)  # /dev/videoN (Linux)
        elif WINDOWS:
            cap = cv2.VideoCapture(self.camera, cv2.CAP_DSHOW)
        else:
            cap = cv2.VideoCapture(self.camera)
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.args.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.args.height)
        return cap

    def distance(self, size):
        """Estimated distance (m) of someone whose face is `size` of the frame
        width: range_k / size (a face ~16 cm wide). range_k depends on the
        camera's field of view; calibrate it from the dashboard."""
        return self.args.range_k / max(size, 1e-6)

    def choose(self, faces, w, h, poses=()):
        """Follow the same person while they stay; switch only to someone clearly
        closer (bigger face). Returns (cx, cy, size, face_xywh) — 0..1 except
        the face box in pixels — or None."""
        if not faces:
            return None
        best, best_score = None, -1.0
        for i, (x, y, fw, fh, *_) in enumerate(faces):
            cx, cy, size = (x + fw / 2) / w, (y + fh / 2) / h, fw / w
            score = size
            if i < len(poses) and poses[i] is not None and self.facing(poses[i]):
                score *= self.args.look_bonus  # whoever looks at the eye gets its attention
            if self.target is not None:
                dist = np.hypot(cx - self.target[0], cy - self.target[1])
                if dist < max(self.target[2], size) * 1.2:
                    score *= self.args.stickiness  # same person as before
            if score > best_score:
                best, best_score = (cx, cy, size, (x, y, fw, fh)), score
        return best

    def crop_face(self, frame, box, out=256):
        """Retina (Reveal): keep the latest crop of the followed face."""
        jpeg = self.crop_jpeg(frame, box, out)
        if jpeg:
            with self.lock:
                self.face_jpeg, self.face_t = jpeg, time.time()

    def crop_jpeg(self, frame, box, out=256):
        """Square crop around the face (forehead to chin, a bit of hair), mirrored
        like a reflection when the image is. JPEG bytes, in memory only."""
        h, w = frame.shape[:2]
        x, y, fw, fh = box
        side = max(fw, fh) * 1.7
        cx, cy = x + fw / 2, y + fh * 0.45
        x0, y0 = int(max(0, cx - side / 2)), int(max(0, cy - side / 2))
        x1, y1 = int(min(w, cx + side / 2)), int(min(h, cy + side / 2))
        if x1 - x0 < 16 or y1 - y0 < 16:
            return None
        crop = cv2.resize(frame[y0:y1, x0:x1], (out, out), interpolation=cv2.INTER_CUBIC)
        if self.args.mirror:
            crop = cv2.flip(crop, 1)
        ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else None

    # Detection settings the dashboard can change live: name -> (min, max).
    SETTINGS = {
        "person_score": (0.2, 0.9),
        "phone_score": (0.15, 0.9),
        "phone_crop_score": (0.15, 0.9),
        "face_score": (0.3, 0.95),
        "look_yaw": (0.1, 0.6),
        "memory_min_face": (30, 160),
        "phone_hand": (0, 1),  # 1 = a phone counts only with a hand on it (MediaPipe)
        "max_distance": (0.5, 8.0),  # m: people farther away are ignored
        "range_k": (0.02, 0.5),  # face size x distance (see distance()); set by calibrate_at
        "calibrate_at": (0.5, 8.0),  # "the person followed is this far (m) right now" -> range_k
    }

    def settings(self):
        return {
            "person_score": self.args.person_score,
            "phone_score": self.args.phone_score,
            "phone_crop_score": self.args.phone_crop_score,
            "face_score": self.args.min_score,
            "look_yaw": self.args.look_yaw,
            "memory_min_face": people_mod.MIN_FACE_PX,
            "phone_hand": 1 if self.args.phone_hand >= 0.5 else 0,
            "max_distance": self.args.max_distance,
            "range_k": round(self.args.range_k, 4),
        }

    def apply_settings(self, new):
        """Clamp and apply; returns the settings now in effect."""
        for k, v in new.items():
            if k not in self.SETTINGS or not isinstance(v, (int, float)):
                continue
            lo, hi = self.SETTINGS[k]
            v = min(hi, max(lo, float(v)))
            if k == "face_score":
                self.args.min_score = v
                if self.detector.yunet is not None:
                    self.detector.yunet.setScoreThreshold(v)
            elif k == "memory_min_face":
                people_mod.MIN_FACE_PX = int(v)
            elif k == "calibrate_at":
                # range_k = face size x real distance, from the median face size
                # of the person followed over the last second (faces only: the
                # estimate from a body box is too rough to calibrate with).
                now = time.time()
                with self.lock:
                    sizes = sorted(sz for t, sz in self.face_sizes if now - t <= 1.0)
                if len(sizes) >= 5:
                    self.args.range_k = min(0.5, max(0.02, sizes[len(sizes) // 2] * v))
            elif k == "phone_hand":
                self.args.phone_hand = 1.0 if v >= 0.5 else 0.0
            else:
                setattr(self.args, k, v)
        if self.object_detector is not None:
            # The detector's own floor must not hide what the filters now accept.
            self.object_detector.score = min(self.args.person_score, self.args.phone_score)
        return self.settings()

    def features(self):
        return {
            "faces": self.detector.name,
            "objects": self.object_detector is not None,
            "eyes": self.eyes is not None,
            "hands": self.hands is not None,
            "people": self.people is not None,
            "touch": self.touch.connected,
            "missing": self.missing,
            "handsSeen": len(self.hands.last_hands) if self.hands else 0,
        }

    def facing(self, pose):
        yaw, pitch = pose
        return abs(yaw) <= self.args.look_yaw and self.args.look_pitch[0] <= pitch <= self.args.look_pitch[1]

    def to_gaze(self, cx, cy):
        x = (cx * 2 - 1) * (-1 if self.args.mirror else 1)
        y = (1 - cy * 2) + self.args.offset_y
        return np.clip([x * self.args.gain_x, y * self.args.gain_y], -1, 1)

    def run(self):
        cap = self.open()
        if cap.isOpened():
            print(f"[camera] {self.camera} opened, detector: {self.detector.name}")
        frames, t0, warned = 0, time.time(), False
        while self.running:
            ok, frame = cap.read() if cap.isOpened() else (False, None)
            if not ok:
                # Don't keep sending the last "someone is present": say the
                # camera is gone, so the eye goes Offline instead of staring.
                with self.lock:
                    self.state = {**self.state, "present": False, "count": 0, "faces": 0, "persons": 0,
                                  "phone": False, "looking": False, "eyesClosed": False, "cameraOk": False}
                if not warned:
                    print(f"[camera] can't read {self.camera}: missing, or in use by another program "
                          "(another camera server? a video call?). Retrying every 2 s; --list shows cameras.")
                    warned = True
                cap.release()
                time.sleep(2)
                cap = self.open()
                continue
            if warned:
                print(f"[camera] {self.camera} is back")
                warned = False
            h, w = frame.shape[:2]
            # Range: faces farther than --max-distance don't exist for the eye
            # (not followed, not "looking", not remembered).
            faces = [f for f in self.detector.detect(frame) if self.distance(f[2] / w) <= self.args.max_distance]
            now = time.time()
            with self.lock:
                objects = self.objects if now - self.objects_t < 0.5 else []
            persons = [o for o in objects if o[0] == PERSON]
            phone = any(o[0] == CELL_PHONE for o in objects)
            poses = [head_pose(f[5]) for f in faces]
            pick = self.choose(faces, w, h, poses)
            # Hand the frame (and the followed face) to the detection thread.
            target = next((i for i, f in enumerate(faces) if pick is not None and tuple(f[:4]) == tuple(pick[3])), -1)
            self.latest = (frame, pick[3] if pick is not None else None, faces, target)
            with self.lock:
                eyes_score = self.eyes_score if now - self.eyes_t < 0.5 else None
            eyes_closed = pick is not None and eyes_score is not None and eyes_score >= self.args.eyes_closed
            if pick is not None:
                self.target, self.last_seen = pick[:3], now
                with self.lock:  # recent face sizes of the person followed (calibration)
                    self.face_sizes.append((now, pick[2]))
                    while self.face_sizes and now - self.face_sizes[0][0] > 1.0:
                        self.face_sizes.pop(0)
            elif persons:
                # Back turned / in profile / too far for the face detector.
                self.target, self.last_seen = self.person_target(persons, w, h), now
            elif self.target is not None and now - self.last_seen > self.args.hold:
                self.target = None  # gone: recenter (was skipped while wave detection ran)
            # Waving: only around the person being followed.
            waving = False
            if self.wave is not None:
                _, waving = self.wave.update(frame, pick[3] if pick else None, now)
            # Looking at the eye: someone's head faces the camera (the camera sits
            # by the eye). Any face counts, not only the followed one.
            looking = any(p is not None and self.facing(p) for p in poses)
            self.poses = poses

            goal = self.to_gaze(*self.target[:2]) if self.target else np.array([0.0, 0.0])
            a = 1 - np.exp(-self.args.smoothing * (1 / 30))
            self.smooth += (goal - self.smooth) * a

            with self.lock:
                self.state = {
                    "x": round(float(self.smooth[0]), 4),
                    "y": round(float(self.smooth[1]), 4),
                    "present": self.target is not None,
                    "count": max(len(faces), len(persons)),
                    "faces": len(faces),
                    "persons": len(persons),
                    "phone": bool(phone),
                    "size": round(float(self.target[2]), 3) if self.target else 0.0,
                    "distance": round(float(self.distance(self.target[2])), 2) if self.target else None,
                    "wave": bool(waving),
                    "looking": bool(looking),
                    "eyesClosed": bool(eyes_closed),
                    "cameraOk": True,
                    "personId": self.person_id if now - self.person_t < 1.0 else None,
                    "middleFinger": now - self.finger_t < 0.3,
                    "blink": round(float(eyes_score), 2) if eyes_score is not None else None,
                }
            # Retina (Reveal): a crop of the followed face, only while the eye asks.
            if pick is not None and now - self.want_face_t < 2.0:
                self.crop_face(frame, pick[3])
            if self.want_preview > 0:
                frame = frame.copy()  # the object thread may still be reading it
                self.annotate(frame, faces, pick, objects)
                ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 70])
                if ok:
                    with self.lock:
                        self.jpeg = buf.tobytes()
            frames += 1
            if now - t0 >= 1:
                self.fps, frames, t0 = frames / (now - t0), 0, now
        cap.release()

    def annotate(self, frame, faces, pick, objects=()):
        h, w = frame.shape[:2]
        if self.hands is not None:
            for pts, flag in self.hands.last_hands:
                col = (73, 80, 247) if flag else (131, 237, 29)
                for px, py in pts:
                    cv2.circle(frame, (int(px), int(py)), 2, col, -1)
        for cid, score, x, y, ow, oh in objects:
            phone = cid == CELL_PHONE
            col = (46, 147, 251) if phone else (180, 120, 255)
            cv2.rectangle(frame, (int(x), int(y)), (int(x + ow), int(y + oh)), col, 3 if phone else 1)
            cv2.putText(frame, f"{'PHONE' if phone else 'person'} {score:.2f}", (int(x) + 3, int(y + oh) - 6),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1, cv2.LINE_AA)
        with self.lock:
            rejected = list(self.rejected_phones)
        for (_c, score, x, y, ow, oh), why in rejected:
            col = (140, 140, 140)
            cv2.rectangle(frame, (int(x), int(y)), (int(x + ow), int(y + oh)), col, 1)
            cv2.putText(frame, f"phone? {score:.2f} {why}", (int(x) + 3, int(y + oh) - 6),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1, cv2.LINE_AA)
        for i, (x, y, fw, fh, score, lm, *_) in enumerate(faces):
            pose = self.poses[i] if i < len(self.poses) else None
            look = pose is not None and self.facing(pose)
            col = (131, 237, 29) if look else (255, 246, 94)
            cv2.rectangle(frame, (int(x), int(y)), (int(x + fw), int(y + fh)), col, 2 if look else 1)
            if lm is not None:
                for px, py in lm:
                    cv2.circle(frame, (int(px), int(py)), 2, col, -1)
            if pose is not None:
                cv2.putText(frame, f"yaw {pose[0]:+.2f} pitch {pose[1]:.2f}{'  LOOK' if look else ''}",
                            (int(x), int(y) - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1, cv2.LINE_AA)
        if self.wave is not None:
            col = (131, 237, 29) if self.state.get("wave") else (120, 120, 120)
            for x0, y0, x1, y1 in self.wave.debug["zones"]:
                cv2.rectangle(frame, (int(x0), int(y0)), (int(x1), int(y1)), col, 1)
        if pick is not None:
            cx, cy, size, _ = pick
            r = int(size * w * 0.6)
            cv2.circle(frame, (int(cx * w), int(cy * h)), r, (73, 80, 247), 2)
            cv2.drawMarker(frame, (int(cx * w), int(cy * h)), (73, 80, 247), cv2.MARKER_CROSS, 18, 2)
        s = self.state
        label = f"{len(faces)} face(s) {s.get('persons', 0)} pers.  gaze {s['x']:+.2f} {s['y']:+.2f}  {self.fps:.0f} fps"
        if s.get("wave"):
            label += "  WAVE"
        if s.get("looking"):
            label += "  LOOKING"
        if s.get("phone"):
            label += "  PHONE"
        if s.get("middleFinger"):
            label += "  MIDDLE FINGER"
        if s.get("blink") is not None:
            label += f"  eyes {'CLOSED' if s.get('eyesClosed') else 'open'} {s['blink']:.2f}"
        cv2.rectangle(frame, (0, 0), (w, 22), (23, 14, 14), -1)
        cv2.putText(frame, label, (8, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 246, 94), 1, cv2.LINE_AA)


# ------------------------------------------------------------------ server
STATUS_PAGE = """<!doctype html><html lang="fr"><meta charset="utf-8">
<title>OEIL // camera</title>
<style>body{margin:0;background:#0e0e17;color:#5ef6ff;font:14px monospace;display:grid;place-items:center;min-height:100vh}
main{border:2px solid #f75049;padding:16px;max-width:680px;width:calc(100% - 32px)}h1{color:#f75049;font-size:16px;letter-spacing:.2em}
img{width:100%;display:block;border:1px solid #f7504966}pre{white-space:pre-wrap}</style>
<main><h1>OEIL // CAMERA TRACKER</h1><img src="/stream.mjpg" alt="preview"><pre id="s"></pre></main>
<script>setInterval(async()=>{document.getElementById('s').textContent=JSON.stringify(await (await fetch('/status.json')).json(),null,1)},500)</script>
</html>"""


def make_app(tracker, rate):
    clients = set()

    async def index(request):
        if request.headers.get("Upgrade", "").lower() == "websocket":
            ws = web.WebSocketResponse(heartbeat=10)
            await ws.prepare(request)
            clients.add(ws)
            try:
                async for msg in ws:  # nothing to read; keep the socket open
                    if msg.type == WSMsgType.ERROR:
                        break
            finally:
                clients.discard(ws)
            return ws
        return web.Response(text=STATUS_PAGE, content_type="text/html")

    async def status(_request):
        with tracker.lock:
            body = {**tracker.state, "fps": round(tracker.fps, 1), "camera": str(tracker.camera),
                    "detector": tracker.detector.name + (" + NanoDet" if tracker.object_detector else "") + (" + MediaPipe" if tracker.eyes else "") + (" + Hands" if tracker.hands else ""), "clients": len(clients),
                    "touch": tracker.touch.down, "touchSensor": tracker.touch.status(),
                    "features": tracker.features(), "settings": tracker.settings()}
        return web.json_response(body, headers={"Access-Control-Allow-Origin": "*"})

    async def face(_request):
        """Latest crop of the followed face (JPEG), for the retina. 204 when
        nobody is followed. Asking for it is what turns the cropping on."""
        tracker.want_face_t = time.time()
        with tracker.lock:
            jpeg, t = tracker.face_jpeg, tracker.face_t
        headers = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}
        if jpeg is None or time.time() - t > 1.0:
            return web.Response(status=204, headers=headers)
        return web.Response(body=jpeg, content_type="image/jpeg", headers=headers)

    cors = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}

    async def people_list(_request):
        """The people met (metadata only, no photos). Memory only."""
        rows = tracker.people.listing() if tracker.people else []
        return web.json_response({"enabled": tracker.people is not None, "people": rows}, headers=cors)

    async def settings_get(_request):
        return web.json_response(tracker.settings(), headers=cors)

    async def settings_post(request):
        """Detection settings from the dashboard (JSON sent as text/plain, so
        the browser needs no CORS preflight)."""
        try:
            new = json.loads(await request.text())
        except ValueError:
            return web.json_response({"error": "bad JSON"}, status=400, headers=cors)
        return web.json_response(tracker.apply_settings(new if isinstance(new, dict) else {}), headers=cors)

    async def people_clear(_request):
        if tracker.people:
            tracker.people.clear()
        print("[people] memory cleared")
        return web.json_response({"ok": True}, headers=cors)

    async def stream(request):
        resp = web.StreamResponse(headers={
            "Content-Type": "multipart/x-mixed-replace; boundary=frame",
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
        })
        await resp.prepare(request)
        tracker.want_preview += 1
        try:
            while True:
                with tracker.lock:
                    jpg = tracker.jpeg
                if jpg:
                    await resp.write(b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n")
                await asyncio.sleep(1 / 15)
        except (ConnectionResetError, asyncio.CancelledError):
            pass
        finally:
            tracker.want_preview -= 1
        return resp

    async def broadcast(_app):
        async def loop():
            while True:
                with tracker.lock:
                    msg = json.dumps({**tracker.state, "touch": tracker.touch.down})
                for ws in list(clients):
                    try:
                        await ws.send_str(msg)
                    except ConnectionResetError:
                        clients.discard(ws)
                await asyncio.sleep(1 / rate)
        task = asyncio.create_task(loop())
        yield
        task.cancel()

    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/status.json", status)
    app.router.add_get("/stream.mjpg", stream)
    app.router.add_get("/face.jpg", face)
    app.router.add_get("/people.json", people_list)
    app.router.add_post("/people/clear", people_clear)
    app.router.add_get("/settings", settings_get)
    app.router.add_post("/settings", settings_post)
    app.cleanup_ctx.append(broadcast)
    return app


def main():
    p = argparse.ArgumentParser(description="Camera tracker for the eye (OpenCV -> WebSocket).")
    p.add_argument("--camera", default="auto", help="'auto' (first USB camera), an index, or /dev/videoN")
    p.add_argument("--list", action="store_true", help="list cameras and exit")
    p.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to serve the LAN (exposes the preview!)")
    p.add_argument("--port", type=int, default=8787)
    p.add_argument("--width", type=int, default=640)
    p.add_argument("--height", type=int, default=480)
    p.add_argument("--rate", type=float, default=30, help="gaze messages per second")
    p.add_argument("--min-score", type=float, default=0.75, help="face detection confidence")
    p.add_argument("--hold", type=float, default=1.0, help="seconds to keep looking after someone disappears")
    p.add_argument("--look-yaw", type=float, default=0.25,
                   help="max |yaw| (nose offset in eye distances) that counts as looking at the eye")
    p.add_argument("--look-pitch", type=float, nargs=2, default=(0.25, 0.8),
                   help="nose position between eyes (0) and mouth (1) that counts as looking")
    p.add_argument("--no-objects", dest="objects", action="store_false",
                   help="disable person + phone detection (NanoDet)")
    p.add_argument("--person-score", type=float, default=0.45, help="person detection confidence")
    p.add_argument("--phone-score", type=float, default=0.4, help="phone detection confidence (full frame)")
    p.add_argument("--phone-crop-score", type=float, default=0.35,
                   help="phone confidence in the second pass, on each person's upper body (enlarged)")
    p.add_argument("--phone-hand", dest="phone_hand", action="store_const", const=1.0, default=0.0,
                   help="a phone counts only with a hand on it (MediaPipe hands; also a dashboard switch)")
    p.add_argument("--max-distance", type=float, default=3.0,
                   help="meters: people farther away are ignored (faces, people, their phones and hands)")
    p.add_argument("--range-k", type=float, default=DEFAULT_RANGE_K,
                   help="distance calibration: face width (fraction of the frame) x distance in m. "
                        "Easier: the dashboard's 'calibrate' button, someone standing at a known distance")
    p.add_argument("--phone-anywhere", action="store_true",
                   help="old behaviour: count phones anywhere, even not held by a person")
    p.add_argument("--no-eyes", dest="eyes", action="store_false",
                   help="disable closed-eye detection (MediaPipe)")
    p.add_argument("--eyes-closed", type=float, default=0.5,
                   help="blink score (0 open .. 1 shut) from which the eyes count as closed")
    p.add_argument("--look-bonus", type=float, default=2.0,
                   help="weight of a face looking at the eye when choosing whom to follow")
    p.add_argument("--touch-port", default="auto",
                   help="touch sensor serial port: auto (first Adafruit board), none, COM3, /dev/ttyACM0...")
    p.add_argument("--touch-baud", type=int, default=115200)
    p.add_argument("--no-people", dest="people", action="store_false",
                   help="don't remember the people met (SFace identities)")
    p.add_argument("--no-hands", dest="hands", action="store_false",
                   help="disable middle finger detection (MediaPipe hands)")
    p.add_argument("--smoothing", type=float, default=10, help="1/s, higher = snappier")
    p.add_argument("--stickiness", type=float, default=1.6, help="bonus for the person already followed")
    p.add_argument("--gain-x", type=float, default=1.0)
    p.add_argument("--gain-y", type=float, default=1.0)
    p.add_argument("--offset-y", type=float, default=0.0, help="shift the gaze up (+) or down (-)")
    p.add_argument("--no-wave", dest="wave", action="store_false", help="disable wave detection")
    p.add_argument("--no-mirror", dest="mirror", action="store_false",
                   help="by default the image is mirrored: the camera faces the audience like the eye does")
    args = p.parse_args()

    if args.list:
        cams = list_cameras()
        for dev, name in cams:
            print(f"{dev}\t{name}")
        if not cams:
            print("no camera found")
        print(f"auto picks: {pick_camera('auto')}")
        return

    tracker = Tracker(args)
    try:
        asyncio.run(serve(args, tracker))
    except KeyboardInterrupt:
        pass
    finally:
        tracker.running = False


async def serve(args, tracker):
    # Bind the port BEFORE touching the camera: if another server already runs,
    # exit cleanly instead of fighting it for the camera.
    runner = web.AppRunner(make_app(tracker, args.rate))
    await runner.setup()
    try:
        await web.TCPSite(runner, args.host, args.port).start()
    except OSError as err:
        await runner.cleanup()
        raise SystemExit(
            f"[camera] port {args.port} is already in use ({err.strerror}). Another camera server is "
            f"probably running: stop it (ss -ltnp | grep {args.port}) or use --port."
        )
    tracker.start()
    print(f"[camera] ws://{args.host}:{args.port}/   preview http://{args.host}:{args.port}/   (Ctrl+C to stop)")
    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    main()
