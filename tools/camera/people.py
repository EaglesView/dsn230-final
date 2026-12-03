"""
The eye's memory of the people it has met — in memory only, never on disk.

Each face YuNet finds is turned into an identity vector by SFace (OpenCV Zoo,
models/face_recognition_sface_2021dec.onnx, Apache 2.0), aligned with YuNet's
landmarks. A face close enough to a known person (cosine similarity) is that
person; a face that matches nobody becomes a new person only after it has been
seen clearly (big enough, facing the camera) for about a second, so a blurry
passer-by or a bad frame doesn't create a ghost.

Per person: best photo so far (largest, most frontal), first / last seen,
time spent in front of the eye, number of visits (back after 30 s away).
The display adds what they did (stared, touched...) from its state machine.

Cleared when the server stops, or via POST /people/clear.
"""
import itertools
import os
import threading
import time

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "models", "face_recognition_sface_2021dec.onnx")

MATCH = 0.40  # cosine similarity: same person (SFace's own threshold is 0.363)
NEW_AFTER_S = 1.0  # an unknown face must be seen clearly this long to become a person
NEW_MIN_HITS = 5
MIN_FACE_PX = 60  # smaller faces are too blurry to identify
RETURN_GAP_S = 30.0  # away longer than this, then back = a new visit
PRESENT_GAP_S = 2.0  # gaps shorter than this still count as time spent
MAX_PEOPLE = 300


def available():
    return os.path.exists(MODEL)


class People:
    def __init__(self):
        self.rec = cv2.FaceRecognizerSF.create(MODEL, "")
        self.lock = threading.Lock()
        self.people = {}  # id -> person dict
        self.ids = itertools.count(1)
        self.candidates = []  # unknown faces being confirmed (several people can arrive together)

    def _embed(self, frame, row):
        aligned = self.rec.alignCrop(frame, np.asarray(row, np.float32).reshape(1, -1))
        emb = self.rec.feature(aligned).flatten().astype(np.float32)
        return emb / (np.linalg.norm(emb) + 1e-9)

    def observe(self, frame, row, box, quality, crop_jpeg, now):
        """One face: returns the person's id, or None (unknown / not yet sure).
        row: YuNet's raw 15 values; box: (x, y, w, h); quality: higher = better
        photo (size x frontality); crop_jpeg: callable -> JPEG bytes of the face."""
        if box[2] < MIN_FACE_PX * 0.6:
            return None
        emb = self._embed(frame, row)
        with self.lock:
            best, best_sim = None, -1.0
            for p in self.people.values():
                sim = float(np.dot(emb, p["emb"]))
                if sim > best_sim:
                    best, best_sim = p, sim
            if best is not None and best_sim >= MATCH:
                self._seen(best, emb, quality, crop_jpeg, now)
                return best["id"]
            # Unknown: confirm over ~1 s of clear views before creating someone.
            # One candidate per unknown face, so two strangers arriving together
            # don't keep resetting each other.
            if box[2] < MIN_FACE_PX:
                return None
            self.candidates = [c for c in self.candidates if now - c["last"] <= 1.0]
            c = max(self.candidates, key=lambda c: float(np.dot(emb, c["emb"])), default=None)
            if c is None or float(np.dot(emb, c["emb"])) < MATCH:
                if len(self.candidates) < 8:
                    self.candidates.append({"emb": emb, "first": now, "last": now, "hits": 1})
                return None
            c["hits"] += 1
            c["last"] = now
            c["emb"] = _norm(c["emb"] + emb)
            if now - c["first"] < NEW_AFTER_S or c["hits"] < NEW_MIN_HITS:
                return None
            self.candidates.remove(c)
            pid = next(self.ids)
            self.people[pid] = {
                "id": pid,
                "emb": c["emb"],
                "first": now,
                "last": now,
                "seconds": 0.0,
                "visits": 1,
                "quality": quality,
                "jpeg": crop_jpeg(),
                "updated": now,
            }
            if len(self.people) > MAX_PEOPLE:
                del self.people[min(self.people)]
            return pid

    def _seen(self, p, emb, quality, crop_jpeg, now):
        gap = now - p["last"]
        if gap < PRESENT_GAP_S:
            p["seconds"] += gap
        elif gap > RETURN_GAP_S:
            p["visits"] += 1
        p["last"] = now
        p["emb"] = _norm(p["emb"] * 0.9 + emb * 0.1)  # adapts slowly (lighting, angle)
        if quality > p["quality"] * 1.15:  # a clearly better photo
            p["quality"] = quality
            p["jpeg"] = crop_jpeg()
            p["updated"] = now

    def listing(self):
        """Metadata for the display (times in ms since the epoch)."""
        with self.lock:
            return [
                {
                    "id": p["id"],
                    "firstSeen": int(p["first"] * 1000),
                    "lastSeen": int(p["last"] * 1000),
                    "seconds": round(p["seconds"], 1),
                    "visits": p["visits"],
                    "updated": int(p["updated"] * 1000),
                }
                for p in sorted(self.people.values(), key=lambda p: p["id"])
            ]

    def photo(self, pid):
        with self.lock:
            p = self.people.get(pid)
            return p["jpeg"] if p else None

    def clear(self):
        with self.lock:
            self.people.clear()
            self.candidates = []
            self.ids = itertools.count(1)


def _norm(v):
    return v / (np.linalg.norm(v) + 1e-9)


if __name__ == "__main__":  # quick self-check: python people.py
    print("SFace model:", MODEL, "ok" if available() else "MISSING")
    t = time.time()
    People()
    print(f"loaded in {time.time() - t:.2f} s")
