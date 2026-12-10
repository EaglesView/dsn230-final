/**
 * Turns the behavior machine's state (lib/behavior.js) into what the eye
 * shows: eyelid shape keys, gaze mode, zoom, pupil, retina reveal.
 *
 * Every output eases toward a per-state target with its own speed (an
 * exponential spring), so any state can interrupt any other mid-motion
 * without a jump. Pure: no three.js, testable with a fake clock.
 *
 * Eyelid shape keys (from the Blender file, 0 = open):
 *   wake  "WakeUp"     slow, sleepy close (Sleep, FallAsleep, Peek slit)
 *   blink "Blink"      quick close (blinks, Hide)
 *   crisp "CrispedEye" squeezed shut (Flinch, Sulk); partly = annoyed glare
 */

const BLINK_MS = 180;
const GLARE_MS = 4000; // after a flinch, the eye stays narrowed this long

// Per state. lids: [wake, blink, crisp] targets; rate: lid speed (1/s);
// blinks: [min, max] ms between natural blinks (null = none);
// gaze: target | linger | away | wander | rest; zoom: scale; pupil: >0 constricted.
const LOOK = {
  Boot: { lids: [1, 0, 0], rate: 4, blinks: null, gaze: "rest", gazeSpeed: 2, zoom: 1, pupil: 0 },
  Offline: { lids: [0, 0, 0], rate: 4, blinks: [2500, 6000], gaze: "wander", gazeSpeed: 8, zoom: 1, pupil: 0.3 },
  Sleep: { lids: [1, 0, 0], rate: 2, blinks: null, gaze: "rest", gazeSpeed: 1, zoom: 1, pupil: 0 },
  Waking: { lids: [0.2, 0, 0], rate: 2.2, blinks: null, gaze: "target", gazeSpeed: 4, zoom: 1, pupil: -0.6 },
  Follow: { lids: [0, 0, 0], rate: 8, blinks: [2500, 6000], gaze: "target", gazeSpeed: null, zoom: 1, pupil: 0.15 },
  Inspect: { lids: [0, 0, 0], rate: 6, blinks: [5000, 9000], gaze: "target", gazeSpeed: 3, zoom: 1.5, pupil: -0.5 },
  SnapBack: { lids: [0, 0, 0], rate: 14, blinks: null, gaze: "target", gazeSpeed: 30, zoom: 1, pupil: 0.15 },
  Reveal: { lids: [0, 0, 0], rate: 6, blinks: null, gaze: "target", gazeSpeed: 12, zoom: 1, pupil: -0.2 },
  Hide: { lids: [0, 1, 0.2], rate: 30, blinks: null, gaze: "away", gazeSpeed: 20, zoom: 1, pupil: 0.5 },
  Peek: { lids: [0.75, 0, 0], rate: 10, blinks: null, gaze: "target", gazeSpeed: 10, zoom: 1, pupil: 0 },
  Flinch: { lids: [0, 0, 1], rate: 60, blinks: null, gaze: "target", gazeSpeed: 8, zoom: 1, pupil: 0.95 },
  Sulk: { lids: [0, 1, 0.45], rate: 8, blinks: null, gaze: "away", gazeSpeed: 3, zoom: 1, pupil: 0.6 },
  FallAsleep: { lids: [1, 0, 0], rate: 1.1, blinks: null, gaze: "linger", gazeSpeed: 2, zoom: 1, pupil: -0.2 },
  // Middle finger up: narrowed, staring straight at them, leaning in, pupil pinpoint.
  Enraged: { lids: [0, 0, 0.55], rate: 18, blinks: null, gaze: "target", gazeSpeed: 25, zoom: 1.15, pupil: 0.95 },
  // Finger down: a cold, narrowed glare, turning away; pupil pinpoint.
  Offended: { lids: [0, 0, 0.45], rate: 12, blinks: null, gaze: "away", gazeSpeed: 6, zoom: 1, pupil: 0.75 },
};

// How fast the zoom moves: Inspect creeps in, SnapBack jumps back.
const ZOOM_RATE = { Inspect: 1.2, SnapBack: 18, Enraged: 6 };

const ease = (v, goal, rate, dt) => v + (goal - v) * (1 - Math.exp(-rate * dt));

/** Smooth 1D value noise in -1..1. */
export function noise1(x) {
  const hash = (n) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const i = Math.floor(x);
  const t = x - i;
  const k = t * t * (3 - 2 * t);
  return hash(i) * (1 - k) + hash(i + 1) * k;
}

export class EyeAnimator {
  constructor(random = Math.random) {
    this.random = random;
    this.wake = 1;
    this.blink = 0;
    this.crisp = 0;
    this.zoom = 1;
    this.pupil = 0;
    this.reveal = 0;
    this.shake = 0;
    this.state = null;
    this.enteredAt = 0;
    this.blinkAt = -Infinity; // start of the current natural blink
    this.nextBlink = 0;
    this.glareUntil = 0;
    this.awaySide = 1;
    this.out = { lids: { wake: 1, blink: 0, crisp: 0 }, gaze: "rest", gazeSpeed: 2, zoom: 1, pupil: 0, reveal: 0, shake: 0 };
  }

  #scheduleBlink(now, look) {
    const [a, b] = look.blinks ?? [3000, 6000];
    this.nextBlink = now + a + this.random() * (b - a);
  }

  /** machine: from step(); person: {x} of the target (NDC) for "away"; returns this.out */
  update(machine, now, dt, person = { x: 0 }) {
    const state = machine.state;
    const look = LOOK[state] ?? LOOK.Offline;

    if (state !== this.state) {
      const from = this.state;
      this.state = state;
      this.enteredAt = now;
      this.#scheduleBlink(now, look);
      if (state === "SnapBack") this.blinkAt = now; // one "innocent" blink
      if (state === "Flinch") this.glareUntil = now + 1400 + GLARE_MS;
      if (state === "Hide" || state === "Sulk" || state === "Offended") this.awaySide = person.x > 0 ? -1 : 1;
      if (from === "Sleep" && state === "Flinch") this.wake = 0; // startled awake
    }
    const age = now - this.enteredAt;

    // Natural blinks.
    if (look.blinks && now >= this.nextBlink) {
      this.blinkAt = now;
      this.#scheduleBlink(now, look);
    }
    const bt = (now - this.blinkAt) / BLINK_MS;
    const pulse = bt >= 0 && bt < 1 ? Math.sin(Math.PI * bt) : 0;

    let [wake, blink, crisp] = look.lids;
    let rate = look.rate;
    if (state === "Flinch") {
      // Slam shut, hold, then 2 quick flutters, then open narrowed.
      if (age < 350) crisp = 1;
      else if (age < 950) {
        crisp = 0.45;
        blink = Math.abs(Math.sin(((age - 350) / 300) * Math.PI));
        rate = 40;
      } else {
        crisp = 0.4;
        rate = 10;
      }
    } else if (now < this.glareUntil && look.blinks) {
      crisp = Math.max(crisp, 0.3); // still annoyed: narrowed glare
    }
    if (state === "Sleep") wake = 1 - 0.04 * Math.max(0, noise1(now / 4000) - 0.6) * 2.5; // rare twitch

    this.wake = ease(this.wake, wake, rate, dt);
    this.blink = ease(this.blink, blink, rate, dt);
    this.crisp = ease(this.crisp, crisp, rate, dt);
    this.zoom = ease(this.zoom, look.zoom, ZOOM_RATE[state] ?? 4, dt);

    const breathe = state === "Follow" || state === "Offline" ? noise1(now / 650) * 0.3 : noise1(now / 1500) * 0.08;
    this.pupil = ease(this.pupil, look.pupil + breathe, state === "Flinch" ? 25 : 5, dt);

    const revealGoal = state === "Reveal" ? 1 : 0;
    this.reveal = ease(this.reveal, revealGoal, revealGoal ? 0.7 : 6, dt);
    if (this.reveal < 1e-3 && !revealGoal) this.reveal = 0;

    if (state === "Flinch") this.shake = age < 450 ? 1 - age / 450 : 0;
    else if (state === "Enraged") this.shake = 0.25 + 0.15 * noise1(now / 120); // trembling with rage
    else this.shake = 0;

    // Mix: the three keys add up in Blender, so don't let them over-close.
    const b = Math.min(Math.max(this.blink, pulse), 1 - this.wake);
    const keep = 1 - this.crisp;
    const o = this.out;
    o.lids.wake = this.wake * keep;
    o.lids.blink = Math.max(b, 0) * keep;
    o.lids.crisp = this.crisp;
    o.gaze = look.gaze;
    o.gazeSpeed = look.gazeSpeed;
    o.away = this.awaySide;
    o.zoom = this.zoom;
    o.pupil = Math.max(-1, Math.min(1, this.pupil));
    o.reveal = this.reveal;
    o.shake = this.shake;
    return o;
  }
}
