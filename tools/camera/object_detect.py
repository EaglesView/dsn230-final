"""
People and phones, with NanoDet-Plus (COCO, 80 classes) through OpenCV DNN.

Model: models/object_detection_nanodet_2022nov.onnx, from OpenCV Zoo
(https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet,
Apache 2.0). About 4 MB, ~10-20 ms per frame on a laptop CPU at 416x416.

The face detector (YuNet) only sees faces turned toward the camera; this sees
whole people (back turned, in profile, far away) and the phone in their hand.
Post-processing follows OpenCV Zoo's nanodet.py.
"""
import os

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "models", "object_detection_nanodet_2022nov.onnx")

PERSON, CELL_PHONE = 0, 67  # COCO class ids


class ObjectDetector:
    SIZE = 416
    STRIDES = (8, 16, 32)  # this export has three heads (52², 26², 13² cells)
    REG_MAX = 7

    def __init__(self, path=MODEL, score=0.35, iou=0.6, rgb=False):
        self.net = cv2.dnn.readNet(path)
        self.score, self.iou, self.rgb = score, iou, rgb
        self.mean = np.array([103.53, 116.28, 123.675], np.float32)
        self.std = np.array([57.375, 57.12, 58.395], np.float32)
        self.project = np.arange(self.REG_MAX + 1, dtype=np.float32)
        self.anchors = []
        for s in self.STRIDES:
            n = self.SIZE // s
            xv, yv = np.meshgrid(np.arange(n) * s, np.arange(n) * s)
            self.anchors.append(np.column_stack((xv.ravel() + 0.5 * (s - 1), yv.ravel() + 0.5 * (s - 1))))

    def letterbox(self, frame):
        """Fit the frame in SIZE x SIZE (keep aspect, pad bottom/right)."""
        h, w = frame.shape[:2]
        k = self.SIZE / max(h, w)
        nw, nh = int(round(w * k)), int(round(h * k))
        canvas = np.zeros((self.SIZE, self.SIZE, 3), np.uint8)
        canvas[:nh, :nw] = cv2.resize(frame, (nw, nh), interpolation=cv2.INTER_AREA)
        return canvas, k

    def detect(self, frame, classes=(PERSON, CELL_PHONE), score=None):
        """List of (class_id, score, x, y, w, h) in frame pixels. score:
        confidence threshold for this call (default: the constructor's)."""
        thr = self.score if score is None else score
        img, k = self.letterbox(frame)
        if self.rgb:
            img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        blob = cv2.dnn.blobFromImage((img.astype(np.float32) - self.mean) / self.std)
        self.net.setInput(blob)
        outs = self.net.forward(self.net.getUnconnectedOutLayersNames())
        # Pair class maps (80 wide) and box maps (4 x 8 bins) by size, finest first.
        by_size = lambda o: -o.shape[1]
        cls_maps = sorted((o for o in outs if o.shape[-1] != 4 * (self.REG_MAX + 1)), key=by_size)
        reg_maps = sorted((o for o in outs if o.shape[-1] == 4 * (self.REG_MAX + 1)), key=by_size)
        boxes, scores, ids = [], [], []
        for cls, reg, anchors, s in zip(cls_maps, reg_maps, self.anchors, self.STRIDES):
            cls = cls.reshape(-1, cls.shape[-1])
            reg = reg.reshape(-1, self.REG_MAX + 1)
            e = np.exp(reg - reg.max(axis=1, keepdims=True))
            dist = ((e / e.sum(axis=1, keepdims=True)) @ self.project).reshape(-1, 4) * s
            cid = cls.argmax(axis=1)
            conf = cls[np.arange(len(cid)), cid]
            keep = (conf >= thr) & np.isin(cid, classes)
            if not keep.any():
                continue
            a, d = anchors[keep], dist[keep]
            x1, y1 = a[:, 0] - d[:, 0], a[:, 1] - d[:, 1]
            x2, y2 = a[:, 0] + d[:, 2], a[:, 1] + d[:, 3]
            boxes += np.column_stack((x1, y1, x2 - x1, y2 - y1)).tolist()
            scores += conf[keep].tolist()
            ids += cid[keep].tolist()
        if not boxes:
            return []
        out = []
        for i in np.array(cv2.dnn.NMSBoxes(boxes, scores, thr, self.iou)).reshape(-1):
            x, y, w, h = (v / k for v in boxes[i])
            out.append((int(ids[i]), float(scores[i]), x, y, w, h))
        return out
