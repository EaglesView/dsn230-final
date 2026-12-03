/**
 * Perception feed for the behavior machine (lib/behavior.js).
 *
 * Two sources write raw frames into the same `createSignals()`:
 *  - camera : tools/camera/server.py over WebSocket (see gaze.js), ~30 Hz
 *             {present, size, looking?, phone?, eyesClosed?, touch?}
 *  - sim    : keyboard on the display, to rehearse without a camera
 *             (1 = someone present, 2 = looking, E = eyes closed, P = phone, hold T = touch)
 *
 * The display reads `perception.signals.read(now)` every frame.
 */
import { createSignals } from "./behavior.js";

export const perception = {
  signals: createSignals(),
  source: "sim", // "camera" | "sim"
  sim: { present: false, looking: false, phone: false, eyesClosed: false, middleFinger: false },
  force: null, // a state name set by the dashboard; the display jumps to it next frame
  personId: null, // who the followed face is (camera server's memory of people), or null
  lastPersonId: null, // the last recognized one, and when (see observedPerson)
  lastPersonAt: -Infinity,
};

/** One camera message. Missing fields fall back to what the current server knows. */
export function cameraFrame(d, now = performance.now()) {
  perception.personId = d.personId ?? null;
  if (perception.personId != null) {
    perception.lastPersonId = perception.personId;
    perception.lastPersonAt = now;
  }
  const present = !!d.present;
  perception.signals.frame(
    {
      present,
      size: Number(d.size) || 0,
      // The face detector (YuNet) only sees faces turned toward it, so until the
      // server sends `looking`, "a face is seen" is the best guess for it.
      looking: typeof d.looking === "boolean" ? d.looking : present,
      phone: !!d.phone,
      eyesClosed: !!d.eyesClosed,
      middleFinger: !!d.middleFinger,
    },
    now
  );
  if (typeof d.touch === "boolean") perception.signals.touch(d.touch, now);
}

/**
 * Who the eye is reacting to: the followed face, or, when that face is
 * hidden for a moment (a hand raised for a middle finger, a phone held up
 * in front of it), the last person recognized within 8 s. Reactions are
 * credited to them on the wall.
 */
export function observedPerson(now = performance.now()) {
  if (perception.personId != null) return perception.personId;
  return now - perception.lastPersonAt < 8000 ? perception.lastPersonId : null;
}

/** Called every frame while the source is "sim": keeps cameraOk true. */
export function simFrame(now = performance.now()) {
  const s = perception.sim;
  perception.signals.frame(
    {
      present: s.present,
      size: s.present ? 0.3 : 0,
      looking: s.looking,
      phone: s.phone,
      eyesClosed: s.eyesClosed,
      middleFinger: s.middleFinger,
    },
    now
  );
}

export function touch(down, now = performance.now()) {
  perception.signals.touch(down, now);
}
