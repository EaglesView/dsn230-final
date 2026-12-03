import { test } from "node:test";
import assert from "node:assert/strict";
import { dossier, formatDuration, subjectLabel } from "../src/lib/dossier.js";

test("labels and durations", () => {
  assert.equal(subjectLabel(7), "Sujet n°007");
  assert.equal(formatDuration(42), "42 s");
  assert.equal(formatDuration(130), "2 min 10 s");
  assert.equal(formatDuration(120), "2 min");
});

test("a passer-by", () => {
  const d = dossier({ id: 1, seconds: 4, visits: 1 });
  assert.match(d, /^N'est resté que 4 s\. /);
});

test("stared, then blinked first", () => {
  const d = dossier({ id: 2, seconds: 40, visits: 1 }, { reveals: 1, longestStare: 14, lostContest: 1 });
  assert.match(d, /^A soutenu mon regard 14 s, a fermé les yeux le premier\. /);
  assert.match(d, /(J'ai gagné|Il a cédé|Pas assez fort)\.$/);
});

test("touching three times wins over everything", () => {
  const d = dossier({ id: 3, seconds: 20, visits: 1 }, { touches: 3, sulked: 1, phones: 1 });
  assert.match(d, /m'a touché 3 fois/i);
  assert.match(d, /(Insistant|Envahissant|Pas de limites)/);
});

test("same person, same verdict (deterministic)", () => {
  const p = { id: 9, seconds: 30, visits: 3 };
  assert.equal(dossier(p, {}), dossier(p, {}));
  assert.match(dossier(p, {}), /revenu 3 fois/i);
});

import { assessment, formatShort } from "../src/lib/dossier.js";

test("short durations", () => {
  assert.equal(formatShort(9), "9s");
  assert.equal(formatShort(130), "2m10");
  assert.equal(formatShort(120), "2m");
});

test("assessment: good and bad people", () => {
  const starer = assessment({ id: 1, seconds: 40, visits: 2 }, { reveals: 1, longestStare: 14 });
  assert.equal(starer.good, true);
  assert.equal(starer.verdict, "FASCINANT");
  assert.deepEqual(starer.facts.map((f) => f.label), ["REGARD 14s", "RETOUR ×2"]);
  const toucher = assessment({ id: 2, seconds: 20, visits: 1 }, { touches: 3, sulked: 1 });
  assert.equal(toucher.good, false);
  assert.equal(toucher.verdict, "INTRUSIF");
  assert.equal(assessment({ id: 3, seconds: 4, visits: 1 }).good, false); // just passed by
});

test("middle finger: red card, INSOLENT", () => {
  const a = assessment({ id: 4, seconds: 30, visits: 1 }, { fingers: 1, reveals: 1, longestStare: 12 });
  assert.equal(a.verdict, "INSOLENT");
  assert.equal(a.facts[0].label, "DOIGT D'HONNEUR");
  assert.equal(a.good, false); // red even though they also held its gaze
});
