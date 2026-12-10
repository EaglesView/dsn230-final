// Behavior FSM scenarios + a 4-hour randomized soak.   cd web && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSignals, initialMachine, step, STATES, TUNING as T } from "../src/lib/behavior.js";

const TICK = 33; // ~30 Hz, like the camera

/** A person, as the camera sees them. */
const NOBODY = { present: false, size: 0, looking: false, phone: false };
const FAR = { present: true, size: 0.05, looking: false, phone: false };
const NEAR = { present: true, size: 0.2, looking: false, phone: false };
const LOOK = { ...NEAR, looking: true };
const PHONE = { ...NEAR, phone: true };

/**
 * Runs a script of segments. Each segment: { ms, cam } (camera frames; null =
 * camera dead) and optionally { touch: true } (one tap at its start).
 * Returns the list of [state, timeMs] transitions and the final machine.
 */
function run(script, { t = T, boot = NEAR } = {}) {
  const sig = createSignals(t);
  let now = 0;
  let m = initialMachine(now);
  const trace = [["Boot", 0]];
  const tick = (cam) => {
    if (cam) sig.frame(cam, now);
    const before = m.state;
    m = step(m, sig.read(now), now, t);
    if (m.state !== before || (m.state === "Flinch" && m.since === now && before === "Flinch")) {
      trace.push([m.state, now]);
    }
    now += TICK;
  };
  // Boot: one frame so Boot -> Sleep, then settle with nobody.
  if (boot) tick(NOBODY);
  for (const seg of script) {
    if (seg.touch) {
      sig.touch(true, now);
      tick(seg.cam);
      sig.touch(false, now);
    }
    const end = now + seg.ms;
    while (now < end) tick(seg.cam);
  }
  return { trace, states: trace.map((x) => x[0]), m, now };
}

const seq = (r) => r.states.join(" > ");
const has = (r, ...states) => {
  // states appear in this order (not necessarily adjacent)
  let i = 0;
  for (const s of r.states) if (s === states[i]) i++;
  return i === states.length;
};

test("empty room stays asleep", () => {
  const r = run([{ ms: 60_000, cam: NOBODY }]);
  assert.equal(seq(r), "Boot > Sleep");
});

test("someone far away (passer-by) does not wake it", () => {
  const r = run([{ ms: 20_000, cam: FAR }]);
  assert.equal(r.m.state, "Sleep");
});

test("someone far away who stares at it for 2 s wakes it", () => {
  const FAR_LOOK = { ...FAR, looking: true };
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 1500, cam: FAR_LOOK }]);
  assert.equal(r.m.state, "Sleep"); // not yet
  const r2 = run([{ ms: 2000, cam: NOBODY }, { ms: 4000, cam: FAR_LOOK }]);
  assert.ok(has(r2, "Sleep", "Waking", "Follow"), seq(r2));
});

test("out of range (smaller than minSize): ignored, even staring", () => {
  const TINY = { present: true, size: 0.02, looking: true, phone: false };
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 10_000, cam: TINY }]);
  assert.equal(r.m.state, "Sleep");
  // ... and a followed person who walks out of range is gone.
  const r2 = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 8000, cam: TINY }]);
  assert.equal(r2.m.state, "Sleep", seq(r2));
});

test("far glances that come and go don't add up to a wake", () => {
  const FAR_LOOK = { ...FAR, looking: true };
  const glances = Array.from({ length: 10 }, () => [
    { ms: 1200, cam: FAR_LOOK },
    { ms: 1500, cam: FAR },
  ]).flat();
  assert.equal(run(glances).m.state, "Sleep");
});

test("approach -> Waking -> Follow", () => {
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }]);
  assert.ok(has(r, "Sleep", "Waking", "Follow"), seq(r));
  assert.equal(r.m.state, "Follow");
});

test("once awake, it keeps following someone who steps back", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 8000, cam: { ...FAR, looking: true } }]);
  assert.equal(r.m.state, "Follow");
});

test("short glance away does not trigger Inspect", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 1500, cam: NEAR }, { ms: 3000, cam: LOOK }]);
  assert.ok(!r.states.includes("Inspect"), seq(r));
});

test("looks away -> Inspect; looks back -> SnapBack -> Follow; cooldown blocks re-inspect", () => {
  const r = run([
    { ms: 3000, cam: LOOK },
    { ms: 4000, cam: NEAR }, // not looking > inspectDelay
    { ms: 1500, cam: LOOK }, // looks back
    { ms: 2800, cam: NEAR }, // looks away again, within cooldown (3 s after snap)
  ]);
  assert.ok(has(r, "Follow", "Inspect", "SnapBack", "Follow"), seq(r));
  assert.equal(r.states.filter((s) => s === "Inspect").length, 1, seq(r));
});

test("someone who walks away without looking: no Inspect on the way out", () => {
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 1000, cam: NEAR }, { ms: 8000, cam: NOBODY }]);
  assert.ok(!r.states.includes("Inspect"), seq(r));
  assert.equal(r.m.state, "Sleep");
});

const SHUT = { ...LOOK, eyesClosed: true };

test("closing the eyes ends the staring contest (Reveal -> Follow), a blink doesn't", () => {
  const blink = run([{ ms: 2000, cam: NOBODY }, { ms: 13_000, cam: LOOK }, { ms: 250, cam: SHUT }, { ms: 1000, cam: LOOK }]);
  assert.equal(blink.m.state, "Reveal", seq(blink));
  const shut = run([{ ms: 2000, cam: NOBODY }, { ms: 13_000, cam: LOOK }, { ms: 800, cam: SHUT }]);
  assert.ok(has(shut, "Reveal", "Follow"), seq(shut));
  assert.equal(shut.m.state, "Follow");
});

test("closing the eyes restarts the 10 s stare", () => {
  // 7 s stare, eyes shut 0.8 s, 7 s stare again: never 10 s in a row -> no Reveal
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 8000, cam: LOOK }, { ms: 800, cam: SHUT }, { ms: 7000, cam: LOOK }]);
  assert.ok(!r.states.includes("Reveal"), seq(r));
});

test("eyes kept closed: it leans in to inspect; eyes open: snaps back", () => {
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 4000, cam: SHUT }, { ms: 1000, cam: LOOK }]);
  assert.ok(has(r, "Follow", "Inspect", "SnapBack"), seq(r));
});

test("SnapBack is fast", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 4000, cam: NEAR }, { ms: 2000, cam: LOOK }]);
  const i = r.trace.findIndex(([s]) => s === "SnapBack");
  const dur = r.trace[i + 1][1] - r.trace[i][1];
  assert.ok(dur <= T.snapBackMs + TICK * 2, `snap took ${dur} ms`);
});

test("person turns their back for good: Inspect, then bored, never stuck zoomed", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 60_000, cam: NEAR }]);
  const inspects = r.trace.filter(([s]) => s === "Inspect");
  assert.ok(inspects.length >= 2, seq(r)); // Inspect, bored -> Follow, Inspect again
  for (let i = 0; i < r.trace.length - 1; i++) {
    if (r.trace[i][0] === "Inspect") assert.ok(r.trace[i + 1][1] - r.trace[i][1] <= T.inspectMaxMs + 100);
  }
});

test("stare 10 s in Follow -> Reveal", () => {
  const r = run([{ ms: 1500, cam: LOOK }, { ms: 11_000, cam: LOOK }]);
  const follow = r.trace.find(([s]) => s === "Follow")[1];
  const reveal = r.trace.find(([s]) => s === "Reveal")?.[1];
  assert.ok(reveal, seq(r));
  // stare counts from when looking is confirmed in Follow (+ debounce)
  assert.ok(reveal - follow >= T.stareMs && reveal - follow <= T.stareMs + 600, `${reveal - follow} ms`);
});

test("a detection drop during the stare doesn't restart it (grace)", () => {
  const r = run([
    { ms: 1500, cam: LOOK },
    { ms: 5000, cam: LOOK },
    { ms: 300, cam: NEAR }, // face flickers / blinks away
    { ms: 5500, cam: LOOK },
  ]);
  assert.ok(r.states.includes("Reveal"), seq(r));
});

test("looking away > grace restarts the stare", () => {
  const r = run([{ ms: 1500, cam: LOOK }, { ms: 6000, cam: LOOK }, { ms: 2000, cam: NEAR }, { ms: 6000, cam: LOOK }]);
  assert.ok(!r.states.includes("Reveal"), seq(r));
});

test("Reveal survives a short glance, ends on a real one", () => {
  const r = run([
    { ms: 13_000, cam: LOOK },
    { ms: 600, cam: NEAR },
    { ms: 2000, cam: LOOK },
    { ms: 3000, cam: NEAR },
  ]);
  const i = r.states.indexOf("Reveal");
  assert.ok(i > 0, seq(r));
  assert.equal(r.states[i + 1], "Follow", seq(r));
  assert.equal(r.states.filter((s) => s === "Reveal").length, 1, seq(r));
});

test("phone -> Hide; phone away -> Peek -> Follow", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 3000, cam: PHONE }, { ms: 5000, cam: LOOK }]);
  assert.ok(has(r, "Follow", "Hide", "Peek", "Follow"), seq(r));
});

test("phone lying in view forever: peeks, then gives up hiding; a new phone hides again", () => {
  const r = run([
    { ms: 3000, cam: LOOK },
    { ms: 70_000, cam: PHONE },
    { ms: 3000, cam: LOOK }, // phone removed
    { ms: 3000, cam: PHONE }, // raised again
  ]);
  const t1 = r.trace.find(([s]) => s === "Hide")[1];
  const back = r.trace.find(([s, t]) => s === "Follow" && t > t1)[1];
  assert.ok(back - t1 <= T.maxHideMs + T.peekEveryMs + T.peekMs + 200, `hidden ${back - t1} ms`);
  assert.equal(r.m.state, "Hide", seq(r));
});

test("approaching with the phone already up keeps it asleep; lowering it wakes it", () => {
  const r = run([{ ms: 5000, cam: PHONE }, { ms: 4000, cam: LOOK }]);
  assert.ok(!r.states.slice(0, r.states.indexOf("Waking")).includes("Follow"));
  assert.ok(has(r, "Sleep", "Waking", "Follow"), seq(r));
});

test("phone interrupts Inspect and Reveal", () => {
  const a = run([{ ms: 3000, cam: LOOK }, { ms: 4000, cam: NEAR }, { ms: 3000, cam: PHONE }]);
  assert.ok(has(a, "Inspect", "Hide"), seq(a));
  const b = run([{ ms: 13_000, cam: LOOK }, { ms: 3000, cam: { ...LOOK, phone: true } }]);
  assert.ok(has(b, "Reveal", "Hide"), seq(b));
});

test("touch -> Flinch -> back to Follow", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 3000, cam: LOOK, touch: true }]);
  assert.ok(has(r, "Follow", "Flinch", "Follow"), seq(r));
});

test("touch while asleep (unseen person) -> Flinch -> Sleep", () => {
  const r = run([{ ms: 3000, cam: NOBODY }, { ms: 3000, cam: NOBODY, touch: true }]);
  assert.ok(has(r, "Sleep", "Flinch", "Sleep"), seq(r));
});

test("touch while hidden -> Flinch -> Hide again", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 3000, cam: PHONE }, { ms: 3000, cam: PHONE, touch: true }]);
  assert.ok(has(r, "Hide", "Flinch", "Hide"), seq(r));
});

test("touch spam -> Sulk, which ends on its own", () => {
  const r = run([
    { ms: 3000, cam: LOOK },
    { ms: 500, cam: LOOK, touch: true },
    { ms: 500, cam: LOOK, touch: true },
    { ms: 15_000, cam: LOOK, touch: true },
  ]);
  assert.ok(has(r, "Flinch", "Sulk", "Follow"), seq(r));
});

test("sensor bounce (touch edges 50 ms apart) counts once", () => {
  const sig = createSignals();
  sig.touch(true, 0);
  sig.touch(false, 20);
  sig.touch(true, 50);
  sig.touch(false, 70);
  assert.equal(sig.read(100).touchSeq, 1);
});

test("camera dies -> Offline; comes back -> resumes", () => {
  const r = run([{ ms: 3000, cam: LOOK }, { ms: 5000, cam: null }, { ms: 3000, cam: LOOK }]);
  assert.ok(has(r, "Follow", "Offline", "Follow"), seq(r));
});

test("touch still works while Offline", () => {
  const r = run([{ ms: T.bootTimeoutMs + 1000, cam: null }, { ms: 3000, cam: null, touch: true }], { boot: null });
  assert.ok(has(r, "Offline", "Flinch", "Offline"), seq(r));
});

test("boot without camera -> Offline after timeout", () => {
  const r = run([{ ms: T.bootTimeoutMs + 500, cam: null }], { boot: null });
  assert.equal(seq(r), "Boot > Offline");
});

test("person leaves mid-Inspect -> FallAsleep -> Sleep; returning during FallAsleep reopens", () => {
  const a = run([{ ms: 3000, cam: LOOK }, { ms: 4000, cam: NEAR }, { ms: 8000, cam: NOBODY }]);
  assert.ok(has(a, "Inspect", "FallAsleep", "Sleep"), seq(a));
  const b = run([{ ms: 3000, cam: LOOK }, { ms: 3500, cam: NOBODY }, { ms: 2000, cam: LOOK }]);
  assert.ok(has(b, "Follow", "FallAsleep", "Follow"), seq(b));
});

test("1-frame detection drop-outs never put it to sleep", () => {
  const script = [];
  for (let i = 0; i < 200; i++) script.push({ ms: 400, cam: LOOK }, { ms: 66, cam: NOBODY });
  const r = run([{ ms: 3000, cam: LOOK }, ...script]);
  assert.ok(!r.states.includes("FallAsleep"), seq(r));
});

// ---------------------------------------------------------------- soak
test("4 hours of random visitors: valid states, nothing stuck, bounded memory", () => {
  let seed = 42;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pick = () => {
    const x = rand();
    if (x < 0.25) return NOBODY;
    if (x < 0.35) return FAR;
    if (x < 0.55) return NEAR;
    if (x < 0.82) return LOOK;
    if (x < 0.85) return { ...LOOK, middleFinger: true };
    if (x < 0.95) return PHONE;
    return null; // camera hiccup
  };
  const MAX = {
    Waking: T.wakeMs,
    SnapBack: T.snapBackMs,
    Flinch: T.flinchMs,
    Sulk: T.sulkMaxMs + T.sulkMs,
    Peek: T.peekMs,
    FallAsleep: T.fallAsleepMs,
    Inspect: T.inspectMaxMs,
    Hide: T.peekEveryMs,
    Boot: T.bootTimeoutMs,
    Offended: T.offendedMs,
    Enraged: T.enragedMaxMs,
  };
  const sig = createSignals();
  let m = initialMachine(0);
  const seen = new Set();
  const FOUR_HOURS = 4 * 3600 * 1000;
  let cam = NOBODY;
  let segEnd = 0;
  for (let now = 0; now < FOUR_HOURS; now += TICK) {
    if (now >= segEnd) {
      cam = pick();
      segEnd = now + 200 + rand() * 15_000;
    }
    if (cam) sig.frame(cam, now);
    if (rand() < 0.0008) sig.touch(true, now);
    else sig.touch(false, now);
    m = step(m, sig.read(now), now);
    seen.add(m.state);
    assert.ok(STATES.includes(m.state), m.state);
    const age = now - m.since;
    if (MAX[m.state] !== undefined) {
      assert.ok(age <= MAX[m.state] + TICK * 2, `${m.state} stuck for ${age} ms at ${now}`);
    }
    assert.ok(m.touches.length <= T.sulkTouches);
  }
  for (const s of STATES) if (s !== "Boot") assert.ok(seen.has(s), `never visited ${s}`);
});

test("middle finger: enraged while it's up, offended (4 s) once it's down, then back to Follow", () => {
  const FINGER = { ...LOOK, middleFinger: true };
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 3000, cam: FINGER }]);
  assert.equal(r.m.state, "Enraged", seq(r));
  const back = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 2000, cam: FINGER }, { ms: 6000, cam: LOOK }]);
  assert.ok(has(back, "Follow", "Enraged", "Offended", "Follow"), seq(back));
  // Enraged ends with the finger: Offended starts within the debounce (300 ms) of it going down.
  const down = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 2000, cam: FINGER }, { ms: 600, cam: LOOK }]);
  assert.equal(down.m.state, "Offended", seq(down));
});

test("middle finger held forever: Enraged is capped, then Offended, cooldown, again — never stuck", () => {
  const FINGER = { ...LOOK, middleFinger: true };
  const held = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 40_000, cam: FINGER }]);
  const enraged = held.states.filter((s) => s === "Enraged").length;
  assert.ok(enraged >= 2 && enraged <= 3, seq(held));
  assert.ok(has(held, "Enraged", "Offended", "Follow", "Enraged"), seq(held));
});

test("a quick hand movement (under 0.5 s) is not a middle finger", () => {
  const FINGER = { ...LOOK, middleFinger: true };
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 300, cam: FINGER }, { ms: 2000, cam: LOOK }]);
  assert.ok(!r.states.includes("Enraged") && !r.states.includes("Offended"), seq(r));
});

test("a phone beats the middle finger (once the phone counts, after 2 s)", () => {
  const BOTH = { ...LOOK, middleFinger: true, phone: true };
  const r = run([{ ms: 2000, cam: NOBODY }, { ms: 3000, cam: LOOK }, { ms: 3000, cam: BOTH }]);
  assert.equal(r.m.state, "Hide", seq(r));
});

// ---------------------------------------------------------------- phone vote
/** `ms` of frames where the phone is seen on the frames `seen(i)` says. */
const flicker = (ms, seen) =>
  Array.from({ length: Math.round(ms / TICK) }, (_, i) => ({ ms: TICK, cam: seen(i) ? { ...LOOK, phone: true } : LOOK }));

test("phone: a false phone flashing in 1 frame of 3 never hides the eye", () => {
  const r = run([{ ms: 3000, cam: LOOK }, ...flicker(30_000, (i) => i % 3 === 0)]);
  assert.ok(!r.states.includes("Hide"), seq(r));
});

test("phone: a false phone seen half the time for 10 s never hides the eye", () => {
  const r = run([{ ms: 3000, cam: LOOK }, ...flicker(10_000, (i) => i % 2 === 0)]);
  assert.ok(!r.states.includes("Hide"), seq(r));
});

test("phone: held 1.5 s is not enough; a real phone that flickers (4 frames of 5) hides it after ~2 s", () => {
  const short = run([{ ms: 3000, cam: LOOK }, { ms: 1500, cam: { ...LOOK, phone: true } }, { ms: 3000, cam: LOOK }]);
  assert.ok(!short.states.includes("Hide"), seq(short));
  const real = run([{ ms: 3000, cam: LOOK }, ...flicker(4000, (i) => i % 5 !== 0)]);
  const hide = real.trace.find(([s]) => s === "Hide");
  assert.ok(hide, seq(real));
  const after = hide[1] - (3000 + TICK); // from the phone's first frame
  assert.ok(after >= T.phoneOnMs - 100 && after <= T.phoneOnMs + 400, `hid after ${after} ms`);
});
