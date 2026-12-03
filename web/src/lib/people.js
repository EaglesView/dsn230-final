/**
 * The people the eye has met, for the wall around the eye.
 *
 * Who they are, their photo and their timings come from the camera server
 * (tools/camera/people.py, polled from /people.json): it recognizes faces,
 * so a returning visitor is the same person. What they did comes from the
 * display's own state machine, tallied here per person while they are the
 * one being followed (`perception.personId`).
 *
 * Memory only, like the server: a reload starts the tallies over, a restart
 * of the server forgets everyone.
 */
import { createStore } from "./store";

export const peopleStore = createStore({ enabled: false, people: [], stats: {}, currentId: null, error: null });

const blankStats = () => ({
  reveals: 0,
  longestStare: 0,
  lostContest: 0,
  inspected: 0,
  touches: 0,
  sulked: 0,
  phones: 0,
  eyesClosed: 0,
  fingers: 0,
});

function bump(id, fn) {
  if (id == null) return;
  const { stats } = peopleStore.get();
  const s = { ...(stats[id] ?? blankStats()) };
  fn(s);
  peopleStore.set({ stats: { ...stats, [id]: s } });
}

let revealStart = null;
let revealId = null;

/** A behavior transition (from EyeCanvas onBehavior), credited to the followed person. */
export function noteTransition({ state, prev, at, eyesClosed }, personId) {
  // Reveal ends the instant they close their eyes: they lost the contest.
  if (prev === "Reveal" && state === "Follow" && eyesClosed) bump(revealId ?? personId, (s) => s.lostContest++);
  if (prev === "Reveal" && revealStart != null) {
    const secs = (at - revealStart) / 1000;
    bump(revealId, (s) => (s.longestStare = Math.max(s.longestStare, secs)));
    revealStart = null;
  }
  if (state === "Reveal") {
    revealStart = at;
    revealId = personId;
    bump(personId, (s) => s.reveals++);
  }
  if (state === "Inspect") bump(personId, (s) => s.inspected++);
  if (state === "Flinch" || (state === "Sulk" && prev !== "Sulk")) bump(personId, (s) => s.touches++);
  if (state === "Sulk") bump(personId, (s) => s.sulked++);
  if (state === "Hide") bump(personId, (s) => s.phones++);
  if (state === "Offended") bump(personId, (s) => s.fingers++);
}

let eyesWereClosed = false;
/** Signals from telemetry (2 Hz): counts the times they closed their eyes. */
export function noteSignals(signals, state, personId) {
  const shut = !!signals?.eyesClosed;
  if (shut && !eyesWereClosed) {
    bump(personId, (s) => {
      s.eyesClosed++;
    });
  }
  eyesWereClosed = shut;
}

/** Poll the camera server's people list while `active`. Returns a stop function. */
export function watchPeople(wsUrl, getCurrentId) {
  const http = (wsUrl ?? "").replace(/^ws(s?):/, "http$1:").replace(/\/$/, "");
  let stopped = false;
  let timer;
  let last = "";
  // ~3 times a second: a new person shows up within ~0.3 s and the time spent
  // ticks live. Localhost and a small list: cheap. Re-render only on change.
  const tick = async () => {
    try {
      const r = await fetch(`${http}/people.json`, { cache: "no-store" });
      const text = await r.text();
      if (!stopped && text !== last) {
        last = text;
        const d = JSON.parse(text);
        peopleStore.set({ enabled: !!d.enabled, people: d.people ?? [], error: null, base: http });
      }
    } catch {
      if (!stopped && peopleStore.get().error == null) peopleStore.set({ error: "serveur caméra injoignable" });
    }
    if (!stopped) {
      const id = getCurrentId();
      if (id !== peopleStore.get().currentId) peopleStore.set({ currentId: id });
      timer = setTimeout(tick, 300);
    }
  };
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Forget everyone: the server's memory and the local tallies. */
export async function forgetEveryone(wsUrl) {
  const http = (wsUrl ?? "").replace(/^ws(s?):/, "http$1:").replace(/\/$/, "");
  try {
    await fetch(`${http}/people/clear`, { method: "POST" });
  } catch {
    /* server down: still clear locally */
  }
  peopleStore.set({ people: [], stats: {}, currentId: null });
}

export function photoUrl(base, person) {
  return `${base}/people/${person.id}.jpg?v=${person.updated}`;
}
