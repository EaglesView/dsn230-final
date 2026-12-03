import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraFrame, observedPerson, perception } from "../src/lib/perception.js";

test("a hidden face (hand / phone in front) still credits the person just seen", () => {
  cameraFrame({ present: true, size: 0.2, personId: 12 }, 1000);
  assert.equal(observedPerson(1000), 12);
  cameraFrame({ present: true, size: 0.2, personId: null }, 2000); // face hidden by a raised hand
  assert.equal(observedPerson(2000), 12);
  assert.equal(observedPerson(9500), null); // gone for more than 8 s: nobody
  cameraFrame({ present: true, size: 0.2, personId: 3 }, 10000);
  assert.equal(observedPerson(10000), 3);
  assert.equal(perception.lastPersonId, 3);
});
