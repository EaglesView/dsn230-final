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
