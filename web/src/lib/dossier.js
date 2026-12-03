/**
 * The eye's one-line verdict on a person, in French, from what it saw.
 * Pure (testable): person = { id, seconds, visits }, stats = {
 *   reveals, longestStare (s), lostContest, inspected, touches, sulked,
 *   phones, eyesClosed }.
 */

const pick = (list, seed) => list[Math.abs(seed) % list.length];

export function subjectLabel(id) {
  return `Sujet n°${String(id).padStart(3, "0")}`;
}

export function formatDuration(s) {
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

export function dossier(person, stats = {}) {
  const st = { reveals: 0, longestStare: 0, lostContest: 0, inspected: 0, touches: 0, sulked: 0, phones: 0, eyesClosed: 0, ...stats };
  const facts = [];
  const seed = person.id * 7;

  if (st.reveals > 0) {
    facts.push(
      st.longestStare >= 1
        ? `a soutenu mon regard ${formatDuration(st.longestStare)}`
        : "a soutenu mon regard"
    );
  }
  if (st.lostContest > 0) facts.push("a fermé les yeux le premier");
  if (st.touches >= 3 || st.sulked > 0) facts.push(`m'a touché ${st.touches} fois`);
  else if (st.touches > 0) facts.push(st.touches === 1 ? "m'a touché" : `m'a touché ${st.touches} fois`);
  if (st.phones > 0) facts.push(st.phones === 1 ? "a sorti un téléphone" : `a sorti un téléphone ${st.phones} fois`);
  if (st.fingers > 0) facts.push("m'a fait un doigt d'honneur");
  if (st.inspected > 0) facts.push("m'a tourné le dos, je l'ai observé de près");
  if (person.visits >= 2) facts.push(`revenu ${person.visits} fois`);
  if (!facts.length) facts.push(person.seconds < 8 ? `n'est resté que ${formatDuration(person.seconds)}` : "m'a regardé, sans plus");

  // Verdict: the strongest trait wins.
  let verdict;
  if (st.sulked > 0 || st.touches >= 3) verdict = pick(["Insistant.", "Envahissant.", "Pas de limites."], seed);
  else if (st.phones > 0) verdict = pick(["Méfiance.", "Voulait me garder pour lui.", "Je n'aime pas être filmé."], seed);
  else if (st.touches > 0) verdict = pick(["Je n'ai pas aimé.", "Trop proche.", "Mal élevé."], seed);
  else if (st.lostContest > 0) verdict = pick(["J'ai gagné.", "Il a cédé.", "Pas assez fort."], seed);
  else if (st.reveals > 0) verdict = pick(["Fascinant.", "Je me souviendrai de ce visage.", "Il m'a vu aussi."], seed);
  else if (person.visits >= 3) verdict = pick(["Fidèle.", "Il revient toujours.", "Un habitué."], seed);
  else if (st.inspected > 0) verdict = pick(["Distrait.", "Ne se savait pas observé.", "Curieux, moi aussi."], seed);
  else if (person.seconds < 8) verdict = pick(["Simple passant.", "Déjà oublié.", "Pressé."], seed);
  else verdict = pick(["Indifférent.", "Rien à signaler.", "Discret."], seed);

  const sentence = facts.join(", ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}. ${verdict}`;
}

/** Short duration for the cards: 42s, 2m10. */
export function formatShort(s) {
  s = Math.round(s);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m${String(r).padStart(2, "0")}` : `${m}m`;
}

/**
 * Terse, technical read-out for a card: facts (each good or bad) and a
 * one-word verdict. `good` decides the card's color (green / red).
 */
export function assessment(person, stats = {}) {
  const st = { reveals: 0, longestStare: 0, lostContest: 0, inspected: 0, touches: 0, sulked: 0, phones: 0, eyesClosed: 0, fingers: 0, ...stats };
  const facts = [];
  if (st.fingers) facts.push({ label: st.fingers > 1 ? `DOIGT D'HONNEUR ×${st.fingers}` : "DOIGT D'HONNEUR", good: false });
  if (st.reveals) facts.push({ label: `REGARD ${formatShort(st.longestStare || 0)}`, good: true });
  if (st.lostContest) facts.push({ label: "A CLIGNÉ", good: true });
  if (st.eyesClosed) facts.push({ label: `YEUX FERMÉS ×${st.eyesClosed}`, good: true });
  if (person.visits >= 2) facts.push({ label: `RETOUR ×${person.visits}`, good: true });
  if (st.touches) facts.push({ label: `CONTACT ×${st.touches}`, good: false });
  if (st.phones) facts.push({ label: `TÉLÉPHONE ×${st.phones}`, good: false });
  if (st.inspected) facts.push({ label: "DOS TOURNÉ", good: false });
  if (!facts.length && person.seconds < 8) facts.push({ label: `PASSAGE ${formatShort(person.seconds)}`, good: false });

  // A middle finger or touching it 3 times weighs more: the card turns red.
  const score = facts.reduce((n, f) => n + (f.good ? 1 : -1), 0) - (st.touches >= 3 || st.sulked ? 2 : 0) - (st.fingers ? 2 : 0);
  let verdict;
  if (st.sulked || st.touches >= 3) verdict = "INTRUSIF";
  else if (st.fingers) verdict = "INSOLENT";
  else if (st.phones) verdict = "MÉFIANCE";
  else if (st.touches) verdict = "CONTACT NON SOLLICITÉ";
  else if (st.lostContest) verdict = "VAINCU";
  else if (st.reveals) verdict = "FASCINANT";
  else if (person.visits >= 3) verdict = "FIDÈLE";
  else if (st.inspected) verdict = "DISTRAIT";
  else if (person.seconds < 8) verdict = "PASSANT";
  else verdict = "NEUTRE";
  return { facts, verdict, good: score >= 0 };
}
