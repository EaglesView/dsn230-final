"""
Are the followed person's eyes closed? MediaPipe Face Landmarker blendshapes
(eyeBlinkLeft / eyeBlinkRight, 0 = open .. 1 = shut).

Model: models/face_landmarker.task (Google MediaPipe, Apache 2.0, ~3.7 MB):
https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task

MediaPipe's own face finder is short-range (faces must be large), so we crop
the face YuNet already found, enlarge it, and run the landmarker on the crop.
~10 ms per face on a laptop CPU.

Optional: needs the `mediapipe` package (see requirements-eyes.txt). Without
it, the server runs as before and never reports closed eyes.
"""
import os

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "models", "face_landmarker.task")

try:
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
except Exception as e:  # not installed / incompatible
    mp = None
    IMPORT_ERROR = e
else:
    IMPORT_ERROR = None


def available():
    """(ok, reason)"""
    if mp is None:
        return False, f"mediapipe not importable ({IMPORT_ERROR})"
    if not os.path.exists(MODEL):
        return False, f"model missing: {MODEL}"
    return True, ""


class EyeState:
    CROP = 256  # landmarker input after enlarging the face

    def __init__(self):
        opts = vision.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=MODEL),
            output_face_blendshapes=True,
            num_faces=1,
            running_mode=vision.RunningMode.IMAGE,
            min_face_detection_confidence=0.3,
        )
        self.landmarker = vision.FaceLandmarker.create_from_options(opts)

    def measure(self, frame, box):
        """box: (x, y, w, h) of a face in frame pixels. Returns the mean blink
        score of both eyes (0 open .. 1 closed), or None if no face was found."""
        h, w = frame.shape[:2]
        x, y, fw, fh = box
        cx, cy, s = x + fw / 2, y + fh / 2, max(fw, fh) * 2.2
        x0, y0 = int(max(0, cx - s / 2)), int(max(0, cy - s / 2))
        x1, y1 = int(min(w, cx + s / 2)), int(min(h, cy + s / 2))
        if x1 - x0 < 8 or y1 - y0 < 8:
            return None
        crop = cv2.resize(frame[y0:y1, x0:x1], (self.CROP, self.CROP), interpolation=cv2.INTER_CUBIC)
        rgb = np.ascontiguousarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
        res = self.landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
        if not res.face_blendshapes:
            return None
        d = {c.category_name: c.score for c in res.face_blendshapes[0]}
        return (d["eyeBlinkLeft"] + d["eyeBlinkRight"]) / 2
