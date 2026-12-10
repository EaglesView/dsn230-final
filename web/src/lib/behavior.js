/**
 * The eye's behavior: what it is "doing" right now, decided from what it
 * perceives. See docs/behavior-fsm.md for the diagram and the reasoning.
 *
 * Two pure layers, no DOM / three.js, so the same code runs in the display
 * and in `node --test` (web/test/behavior.test.mjs):
 *
 *   raw perception (camera frames, touch edges)
 *        │  createSignals()   debounce + hysteresis, staleness -> cameraOk
 *        ▼
 *   signals { cameraOk, present, near, looking, phone, touchSeq }
 *        │  step()            the state machine (states + timers)
 *        ▼
 *   machine { state, since, ... }   -> the animator turns it into lids,
 *                                      gaze, zoom, pupil, retina media
 *
 * Rules that keep it safe for a long exhibition:
 *  - Every transient state (Waking, SnapBack, Flinch, Sulk, Peek, FallAsleep)
 *    ends on a timer, whatever the inputs do. Nothing waits for an event that
 *    might never come.
 *  - Perception drops (camera lost) are a state of their own (Offline), not a
 *    frozen "last known" input.
 *  - Touch is an edge counter (touchSeq), so a touch is never missed between
 *    two frames and never counted twice.
 */

export const STATES = [
  "Boot", // starting: waiting for the camera
  "Offline", // camera lost: autonomous eye (wanders, blinks), touch still works
  "Sleep", // nobody near: lids closed
  "Waking", // someone approached: lids open
  "Follow", // tracks the person; counts the stare
  "Inspect", // person there but not looking: eye comes closer, bigger
  "SnapBack", // they looked back: back in place, fast, "nothing happened"
  "Reveal", // stared 10 s: their face fades in inside the pupil (closing the eyes ends it)
  "Hide", // a phone is pointed at it: lids shut
  "Peek", // checks whether the phone is gone
  "Flinch", // touched: abrupt close + blinks
  "Sulk", // touched again and again: shuts and turns away for a while
  "FallAsleep", // the person left: lingers where they were, then closes
  "Enraged", // a middle finger is up: red screen, glares straight at them
  "Offended", // the finger went down: cold glare, looks away
];

export const TUNING = {
  // signals (createSignals)
  presentOnMs: 300, // seen this long -> present
  presentOffMs: 2500, // unseen this long -> gone (bridges detection drop-outs)
  minSize: 0.04, // range: smaller (farther) people are ignored completely (raise = must come closer)
  nearSize: 0.12, // target size (0..1 of frame width) that counts as "approached"
  nearOnMs: 400,
  nearOffMs: 1500,
  lookOnMs: 250,
  lookOffMs: 500,
  eyesClosedOnMs: 400, // shut this long = really closed (a normal blink is 100-300 ms)
  eyesClosedOffMs: 150,
  phoneOnMs: 2000, // a phone must be around this long, seen in phoneOnShare of the frames (false positives)
  phoneOnShare: 0.7, // (not 100 %: the detector flickers even on a real phone)
  phoneOffMs: 1500, // gone: seen in under 20 % of the frames over this long
  cameraStaleMs: 1500, // no camera frame this long -> cameraOk = false
  touchGapMs: 250, // touch edges closer than this are sensor bounce
  touchStuckMs: 8000, // touch held longer = sensor stuck, ignore until released

  // machine (step)
  bootTimeoutMs: 6000, // no camera by then -> Offline
  wakeMs: 1200,
  wakeLookMs: 2000, // looked at steadily this long wakes it even from afar (not "near")
  inspectDelayMs: 2500, // not looking this long in Follow -> Inspect
  inspectMaxMs: 20000, // bored: back to Follow
  inspectCooldownMs: 3000, // after SnapBack / boredom, no Inspect for this long
  snapBackMs: 500,
  stareMs: 10000, // looking this long in Follow -> Reveal
  stareGraceMs: 1000, // a look lost shorter than this keeps the stare going
  flinchMs: 1400,
  sulkTouches: 3, // this many touches...
  sulkWindowMs: 15000, // ...within this window -> Sulk
  sulkMs: 8000,
  sulkMaxMs: 25000, // touching during Sulk extends it, up to this
  peekEveryMs: 6000, // while hidden, peek this often
  peekMs: 1200,
  maxHideMs: 45000, // same phone still there after this -> ignore it (phone on a table)
  fallAsleepMs: 3000,
  enragedMaxMs: 10000, // red, while the finger stays up, at most this long (then Offended anyway)
  offendedMs: 4000, // glares and looks away this long
  offendedCooldownMs: 3000, // then ignores the finger this long (no loop while it's held)
  fingerOnMs: 500, // a middle finger must be held this long (no false alarm from a passing hand)
  fingerOffMs: 300,
};

export function initialMachine(now) {
  return {
    state: "Boot",
    prev: null,
    since: now,
    touchSeq: 0,
    touches: [], // times of recent touches (sulk window)
    lookSince: null, // stare start (Follow)
    awaySince: null, // look lost since (Follow)
    cooldownUntil: 0, // no Inspect before this
    offendedUntil: 0, // no new Offended before this
    hideStart: null, // start of the current phone episode
    phoneIgnored: false,
    sulkStart: null,
  };
}

/** Advance the machine to `now`. Pure: returns a new object. */
export function step(m, s, now, t = TUNING) {
  const n = { ...m };
  const age = now - n.since;

  const go = (state) => {
    if (state !== n.state) {
      n.prev = n.state;
      n.state = state;
      n.since = now;
    }
    return n;
  };
  const follow = () => {
    n.lookSince = s.looking ? now : null;
    n.awaySince = s.looking ? null : now;
    return go("Follow");
  };

  // Touch edges (counted even during Boot so they don't fire late).
  const touched = s.touchSeq !== n.touchSeq;
  n.touchSeq = s.touchSeq;

  if (n.state === "Boot") {
    if (s.cameraOk) return go("Sleep");
    return age >= t.bootTimeoutMs ? go("Offline") : n;
  }

  // Phone episodes: a phone that disappears is forgiven and forgotten.
  if (!s.phone) {
    n.phoneIgnored = false;
    n.hideStart = null;
  }
  // A function, not a value: Peek can set phoneIgnored just before settling.
  const phoneOn = () => s.cameraOk && s.phone && !n.phoneIgnored;
  const phone = phoneOn();
  const hide = () => {
    n.hideStart ??= now;
    return go("Hide");
  };
  // Where to go when a reaction ends: re-read the world.
  const settle = () => {
    if (!s.cameraOk) return go("Offline");
    if (phoneOn()) return hide();
    if (s.present) return follow();
    return go("Sleep");
  };

  // 1. Touch beats everything: the most direct action always gets feedback.
  if (touched) {
    n.touches = [...n.touches.filter((x) => now - x < t.sulkWindowMs), now];
    if (n.state === "Sulk") {
      if (now - n.sulkStart < t.sulkMaxMs) n.since = now; // extend
      return n;
    }
    if (n.touches.length >= t.sulkTouches) {
      n.touches = [];
      n.sulkStart = now;
      return go("Sulk");
    }
    // (Re)start the flinch; keep the state it interrupted for the animator.
    if (n.state !== "Flinch") n.prev = n.state;
    n.state = "Flinch";
    n.since = now;
    return n;
  }

  switch (n.state) {
    case "Flinch":
      return age >= t.flinchMs ? settle() : n;

    case "Sulk":
      return age >= t.sulkMs ? settle() : n;

    case "Offline":
      return s.cameraOk ? settle() : n;
  }

  // 2. Camera lost: stop trusting perception.
  if (!s.cameraOk) return go("Offline");

  switch (n.state) {
    case "Sleep":
      // Someone who comes close wakes it, or someone who stares at it from
      // afar for a while (passers-by don't). Never with a phone up.
      if (s.present && s.looking && !phone) n.lookSince ??= now;
      else n.lookSince = null;
      if (!phone && s.present && (s.near || now - (n.lookSince ?? now) >= t.wakeLookMs)) {
        n.lookSince = null;
        return go("Waking");
      }
      return n;

    case "Hide":
      if (!phone || age >= t.peekEveryMs) return go("Peek");
      return n;

    case "Peek":
      if (age < t.peekMs) return n;
      // Same phone still there after maxHideMs: it's lying around, not filming.
      if (phone && now - n.hideStart >= t.maxHideMs) n.phoneIgnored = true;
      return settle();
  }

  // 3. Awake states: a phone shuts the eye.
  if (phone) return hide();

  // A middle finger: enraged while it's up (red screen), then offended (looks
  // away), from any awake state.
  if (s.middleFinger && n.state !== "Enraged" && n.state !== "Offended" && now >= n.offendedUntil) return go("Enraged");

  switch (n.state) {
    case "Waking":
      if (age < t.wakeMs) return n;
      return s.present ? follow() : go("FallAsleep");

    case "FallAsleep":
      if (s.present) return follow();
      return age >= t.fallAsleepMs ? go("Sleep") : n;

    case "Follow":
      if (!s.present) return go("FallAsleep");
      if (s.looking) {
        n.awaySince = null;
        n.lookSince ??= now;
        if (now - n.lookSince >= t.stareMs) return go("Reveal");
      } else {
        n.awaySince ??= now;
        const away = now - n.awaySince;
        // Closing the eyes restarts the stare at once; a lost detection gets a grace.
        if (away > t.stareGraceMs || s.eyesClosed) n.lookSince = null;
        // Only someone actually in view (not the 2.5 s "present" hold of a
        // person who just walked out): don't lean in on an empty frame.
        if (away >= t.inspectDelayMs && now >= n.cooldownUntil && s.seen !== false) return go("Inspect");
      }
      return n;

    case "Inspect":
      if (!s.present) return go("FallAsleep");
      if (s.looking) return go("SnapBack");
      if (age >= t.inspectMaxMs) {
        n.cooldownUntil = now + t.inspectCooldownMs;
        return follow();
      }
      return n;

    case "SnapBack":
      if (age < t.snapBackMs) return n;
      n.cooldownUntil = now + t.inspectCooldownMs;
      return s.present ? follow() : go("FallAsleep");

    case "Enraged":
      return !s.middleFinger || age >= t.enragedMaxMs ? go("Offended") : n;

    case "Offended":
      if (age < t.offendedMs) return n;
      n.offendedUntil = now + t.offendedCooldownMs;
      return s.present ? follow() : go("FallAsleep");

    case "Reveal":
      if (!s.present) return go("FallAsleep");
      // Staring contest: whoever closes their eyes loses. Blinks are filtered
      // by the signal (eyesClosedOnMs), so this ends it right away.
      if (s.eyesClosed) return follow();
      if (s.looking) {
        n.awaySince = null;
        return n;
      }
      n.awaySince ??= now;
      return now - n.awaySince > t.stareGraceMs ? follow() : n;
  }
  return n;
}

/** Boolean with separate on/off delays (hysteresis in time). */
export class Debounce {
  constructor(onMs, offMs) {
    this.onMs = onMs;
    this.offMs = offMs;
    this.value = false;
    this.pending = null;
  }
  update(raw, now) {
    raw = !!raw;
    if (raw === this.value) this.pending = null;
    else {
      this.pending ??= now;
      if (now - this.pending >= (raw ? this.onMs : this.offMs)) {
        this.value = raw;
        this.pending = null;
      }
    }
    return this.value;
  }
}

/**
 * Boolean by vote, for flickering detectors. Turns on once something has
 * been around for `onMs` since it first appeared AND was seen in at least
 * `share` of the samples since then; off when it was seen in at most
 * `offShare` of the samples over the last `offMs`. A real phone seen in 80 %
 * of the frames gets through after onMs; a false one flashing now and then
 * never does. A candidate that fades (seen in < 30 % of the last 0.5 s)
 * starts over.
 */
export class Vote {
  constructor(onMs, offMs, share = 0.7, offShare = 0.2) {
    Object.assign(this, { onMs, offMs, share, offShare });
    this.value = false;
    this.since = null; // first sighting of the current candidate
    this.samples = []; // [time, 0|1], oldest first
  }
  #share(now, ms) {
    let n = 0, yes = 0;
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i][0] > now - ms; i--) {
      n++;
      yes += this.samples[i][1];
    }
    return n ? yes / n : 0;
  }
  update(raw, now) {
    this.samples.push([now, raw ? 1 : 0]);
    const keep = Math.max(this.onMs * 3, this.offMs);
    while (this.samples.length && this.samples[0][0] < now - keep) this.samples.shift();
    if (this.value) {
      if (this.#share(now, this.offMs) <= this.offShare) {
        this.value = false;
        this.since = null;
      }
      return this.value;
    }
    if (raw && this.since === null) this.since = now;
    if (this.since !== null && this.#share(now, 500) < 0.3) this.since = null; // faded
    if (this.since !== null && now - this.since >= this.onMs && this.#share(now, now - this.since + 1) >= this.share) {
      this.value = true;
    }
    return this.value;
  }
}

/**
 * Turns raw perception into the signals `step` reads.
 *   frame({ present, size, looking, phone }, now)   each camera message
 *   touch(down, now)                                 touch sensor level
 *   read(now)                                        -> signals, call every tick
 */
export function createSignals(t = TUNING) {
  const present = new Debounce(t.presentOnMs, t.presentOffMs);
  const near = new Debounce(t.nearOnMs, t.nearOffMs);
  const looking = new Debounce(t.lookOnMs, t.lookOffMs);
  const phone = new Vote(t.phoneOnMs, t.phoneOffMs, t.phoneOnShare);
  const seen = new Debounce(0, 400); // in view right now (bridges single missed frames only)
  const eyesClosed = new Debounce(t.eyesClosedOnMs, t.eyesClosedOffMs);
  const finger = new Debounce(t.fingerOnMs, t.fingerOffMs);
  let raw = { present: false, size: 0, looking: false, phone: false, eyesClosed: false, middleFinger: false };
  let lastFrame = -Infinity;
  let touchSeq = 0;
  let touchDown = null; // time the current touch started
  let lastTouch = -Infinity;
  let touchStuck = false;

  return {
    frame(r, now) {
      raw = r;
      lastFrame = now;
    },
    touch(down, now) {
      if (down && touchDown === null) {
        touchDown = now;
        if (now - lastTouch >= t.touchGapMs) touchSeq++;
        lastTouch = now;
      } else if (!down) {
        touchDown = null;
        touchStuck = false;
      }
    },
    read(now) {
      const cameraOk = now - lastFrame <= t.cameraStaleMs;
      let r = cameraOk ? raw : { present: false, size: 0, looking: false, phone: false, eyesClosed: false };
      // Out of range (too far): as if nobody were there. A phone still counts.
      if (r.present && r.size < t.minSize) r = { present: false, size: 0, looking: false, phone: r.phone, eyesClosed: false, middleFinger: false };
      const p = present.update(r.present, now);
      // Size hysteresis: once near, stay near down to 80% of the threshold.
      const nearRaw = r.present && r.size >= (near.value ? t.nearSize * 0.8 : t.nearSize);
      const shut = eyesClosed.update(r.present && r.eyesClosed, now);
      const fing = finger.update(r.present && r.middleFinger, now); // always updated (no short-circuit)
      // Looking = head toward the eye AND eyes open: closed eyes see nothing.
      const l = looking.update(r.present && r.looking, now) && !shut;
      if (touchDown !== null && now - touchDown > t.touchStuckMs) touchStuck = true;
      return {
        cameraOk,
        present: p,
        near: near.update(nearRaw, now),
        looking: p && l,
        seen: seen.update(r.present, now),
        eyesClosed: p && shut,
        middleFinger: p && fing,
        phone: ((phone.onMs = t.phoneOnMs), (phone.share = t.phoneOnShare), phone.update(r.phone, now)), // live tuning
        touchSeq,
        touchStuck,
      };
    },
  };
}
