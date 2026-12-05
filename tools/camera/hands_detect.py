"""
Middle finger detection, with MediaPipe Hand Landmarker (21 points per hand).

Model: models/hand_landmarker.task (Google MediaPipe, Apache 2.0, ~8 MB):
https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task

Hands are small at a distance, so the landmarker runs on each person's upper
body (NanoDet box), enlarged, rather than on the whole frame; with nobody
detected, on the whole frame (works up close).

The gesture: the middle finger extended while the index, ring and little
fingers are folded (thumb ignored). A finger is extended when its tip is far
from the wrist compared to its base knuckle. Works palm or back facing.

Optional: needs `mediapipe` (see requirements-eyes.txt).
"""
import math
import os

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "models", "hand_landmarker.task")

try:
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
except Exception as e:
    mp = None
    IMPORT_ERROR = e
else:
    IMPORT_ERROR = None

# Landmark indices: 0 wrist; (base knuckle, tip) per finger.
WRIST = 0
FINGERS = {"index": (5, 8), "middle": (9, 12), "ring": (13, 16), "pinky": (17, 20)}
# Real hands are less clean than the textbook: a straight middle finger is
# ~1.8-2.0, a curled one ~0.9-1.3, depending on the angle to the camera.
EXTENDED = 1.55  # tip-to-wrist / knuckle-to-wrist above this: extended
FOLDED = 1.35  # below this: folded


def available():
    if mp is None:
        return False, f"mediapipe not importable ({IMPORT_ERROR})"
    if not os.path.exists(MODEL):
        return False, f"model missing: {MODEL}"
    return True, ""


def finger_ratios(pts):
    """pts: 21 (x, y[, z]) points. Returns {finger: tip/knuckle distance ratio to the wrist}."""
    w = np.asarray(pts[WRIST][:2], float)
    out = {}
    for name, (base, tip) in FINGERS.items():
        b = np.linalg.norm(np.asarray(pts[base][:2], float) - w)
        t = np.linalg.norm(np.asarray(pts[tip][:2], float) - w)
        out[name] = t / max(b, 1e-6)
    return out


def is_middle_finger(pts):
    r = finger_ratios(pts)
    return r["middle"] > EXTENDED and all(r[f] < FOLDED for f in ("index", "ring", "pinky"))


class Hands:
    CROP = 384  # landmarker input after enlarging the region

    def __init__(self):
        opts = vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=MODEL),
            num_hands=4,
            running_mode=vision.RunningMode.IMAGE,
            min_hand_detection_confidence=0.5,
            min_hand_presence_confidence=0.5,
        )
        self.landmarker = vision.HandLandmarker.create_from_options(opts)
        self.last_hands = []  # for the preview: lists of 21 (x, y) in frame pixels, + flag

    def _run(self, img):
        rgb = np.ascontiguousarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        res = self.landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
        return [[(p.x, p.y) for p in hand] for hand in res.hand_landmarks]

    def detect(self, frame, persons):
        """True if someone shows a middle finger. persons: NanoDet boxes
        (class, score, x, y, w, h); up to 3 people, largest first."""
        h, w = frame.shape[:2]
        regions = []
        for _c, _s, x, y, pw, ph in sorted(persons, key=lambda o: -o[4] * o[5])[:3]:
            # Upper body, widened: raised hands go above and beside the box.
            cx, top = x + pw / 2, y - ph * 0.15
            side = max(pw * 1.6, ph * 0.9)
            regions.append((cx - side / 2, top, side, side))
        if not regions:
            regions.append((0, 0, w, h))
        found = False
        self.last_hands = []
        for rx, ry, rw, rh in regions:
            x0, y0 = int(max(0, rx)), int(max(0, ry))
            x1, y1 = int(min(w, rx + rw)), int(min(h, ry + rh))
            if x1 - x0 < 32 or y1 - y0 < 32:
                continue
            crop = frame[y0:y1, x0:x1]
            scale = self.CROP / max(crop.shape[:2])
            if scale > 1:
                crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
            for hand in self._run(crop):
                flag = is_middle_finger(hand)
                found |= flag
                self.last_hands.append(([(x0 + px * (x1 - x0), y0 + py * (y1 - y0)) for px, py in hand], flag))
        return found


if __name__ == "__main__":
    # Self-check of the gesture rule on a synthetic hand (no camera needed).
    def hand(extended):
        pts = [(0.0, 0.0)] * 21
        pts = list(pts)
        for i, (name, (base, tip)) in enumerate(FINGERS.items()):
            ang = math.radians(-60 + i * 25)
            d = (math.sin(ang), -math.cos(ang))
            pts[base] = (d[0] * 1.0, d[1] * 1.0)
            pts[tip] = (d[0] * (2.2 if name in extended else 1.1), d[1] * (2.2 if name in extended else 1.1))
        return pts

    print("middle only  ->", is_middle_finger(hand({"middle"})))
    print("open hand    ->", is_middle_finger(hand({"index", "middle", "ring", "pinky"})))
    print("fist         ->", is_middle_finger(hand(set())))
    print("peace sign   ->", is_middle_finger(hand({"index", "middle"})))
