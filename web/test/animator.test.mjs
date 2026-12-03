import { test } from "node:test";
import assert from "node:assert/strict";
import { EyeAnimator } from "../src/lib/animator.js";
import { STATES } from "../src/lib/behavior.js";

const DT = 1 / 60;
/** Hold `state` for `ms`, return the last output. */
function hold(a, state, ms, t0 = 0) {
  let out;
  const m = { state };
  for (let t = 0; t <= ms; t += DT * 1000) out = a.update(m, t0 + t, DT, { x: 0.3 });
  return out;
}
// The keys add up in the mesh: their sum is how closed the eye is.
const closure = (o) => o.lids.wake + o.lids.blink + o.lids.crisp;

test("asleep = lids closed, following = open", () => {
  const a = new EyeAnimator(() => 0.5);
  assert.ok(closure(hold(a, "Sleep", 4000)) > 0.9);
  const f = hold(a, "Follow", 1500, 5000);
  assert.ok(f.lids.wake < 0.05 && f.lids.crisp < 0.05);
});

test("flinch slams shut within 100 ms, then reopens narrowed", () => {
  const a = new EyeAnimator(() => 0.5);
  hold(a, "Follow", 1000);
  assert.ok(hold(a, "Flinch", 100, 2000).lids.crisp > 0.9);
  const glare = hold(a, "Follow", 1500, 3500);
  assert.ok(glare.lids.crisp > 0.2 && glare.lids.crisp < 0.5, `glare ${glare.lids.crisp}`);
  assert.ok(hold(a, "Follow", 6000, 5100).lids.crisp < 0.05); // annoyance passes
});

test("hide shuts fast; peek is a slit", () => {
  const a = new EyeAnimator(() => 0.5);
  hold(a, "Follow", 500);
  assert.ok(closure(hold(a, "Hide", 150, 1000)) > 0.9);
  const p = hold(a, "Peek", 600, 2000);
  assert.ok(p.lids.wake > 0.6 && p.lids.wake < 0.8);
});

test("inspect zooms in slowly, snap back returns fast", () => {
  const a = new EyeAnimator(() => 0.5);
  assert.ok(hold(a, "Inspect", 3000).zoom > 1.4);
  assert.ok(hold(a, "SnapBack", 300, 4000).zoom < 1.01);
});

test("reveal fades in over seconds and out fast", () => {
  const a = new EyeAnimator(() => 0.5);
  assert.ok(hold(a, "Reveal", 1000).reveal < 0.6);
  assert.ok(hold(a, "Reveal", 5000, 1100).reveal > 0.95);
  assert.equal(hold(a, "Follow", 1500, 7000).reveal, 0);
});

test("random state changes for a simulated hour: outputs stay finite and in range", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const a = new EyeAnimator(rnd);
  let t = 0;
  let state = "Sleep";
  while (t < 3600e3) {
    if (rnd() < 0.002) state = STATES[Math.floor(rnd() * STATES.length)];
    const o = a.update({ state }, t, DT, { x: rnd() * 2 - 1 });
    for (const v of [o.lids.wake, o.lids.blink, o.lids.crisp, o.reveal]) assert.ok(v >= 0 && v <= 1.0001, `${state} ${v}`);
    assert.ok(o.lids.wake + o.lids.blink + o.lids.crisp <= 1.0001, `over-closed in ${state}`);
    assert.ok(Number.isFinite(o.zoom) && o.zoom >= 1 && o.zoom <= 1.5001);
    assert.ok(o.pupil >= -1 && o.pupil <= 1);
    t += DT * 1000;
  }
});
