import { useEffect, useMemo, useRef, useState } from "react";
import { peopleStore } from "../lib/people";
import { assessment, formatShort } from "../lib/dossier";

/**
 * The wall of people the eye has met, around (never over) the eye's area.
 *
 * Cards sit on a grid over the whole screen minus the eye's rectangle; the
 * newest person takes the free cell nearest the eye and the others move one
 * cell outward (animated). When the cells run out, cards shrink a step at a
 * time, then the oldest leave the wall (the server still remembers them).
 *
 * rect: the eye's area { x, y, w, h } in fractions of the screen.
 * blocked: other areas to keep free (legend, banner), same units.
 */
const ASPECT = 0.9; // card height / width (text only: no photos)
const SCALES = [1, 0.85, 0.72, 0.6];

export default function PeopleWall({ rect, blocked = [] }) {
  const { people, stats, currentId, enabled } = peopleStore.use();
  const host = useRef(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    if (host.current) ro.observe(host.current);
    return () => ro.disconnect();
  }, []);

  const ordered = useMemo(() => [...people].sort((a, b) => b.firstSeen - a.firstSeen), [people]);
  const blockKey = JSON.stringify(blocked);
  const layout = useMemo(() => placeCards(ordered.length, size, rect, blocked), [ordered.length, size, rect, blockKey]);

  return (
    <div ref={host} className="absolute inset-0 overflow-hidden pointer-events-none" aria-label="Personnes rencontrées">
      <style>{`
        @keyframes card-in { from { opacity: 0; transform: var(--to) scale(0.6); filter: brightness(3); } to { opacity: 1; transform: var(--to) scale(1); filter: none; } }
      `}</style>
      {enabled && ordered.length === 0 && (
        <p
          className="absolute font-serif text-sm tracking-[0.3em] text-success/50 uppercase"
          style={freeLabelPos(rect)}
        >
          MÉMOIRE VIDE · EN ATTENTE
        </p>
      )}
      {ordered.slice(0, layout.cells.length).map((p, i) => (
        <Card
          key={p.id}
          person={p}
          stats={stats[p.id]}
          current={p.id === currentId}
          cell={layout.cells[i]}
          w={layout.w}
        />
      ))}
      {ordered.length > layout.cells.length && (
        <p className="absolute bottom-2 right-3 font-serif text-xs uppercase tracking-widest text-success/40">
          +{ordered.length - layout.cells.length} EN MÉMOIRE
        </p>
      )}
    </div>
  );
}

function Card({ person, stats = {}, current, cell, w }) {
  const to = `translate(${cell.x}px, ${cell.y}px)`;
  const met = new Date(person.firstSeen).toTimeString().slice(0, 5);
  const { facts, verdict, good } = assessment(person, stats);
  // One color per card: green = good, red = bad (theme success / primary).
  const ink = good ? "text-success" : "text-primary";
  const edge = good ? "border-success/60" : "border-primary/60";
  return (
    <article
      className={`absolute top-0 left-0 flex flex-col border bg-black/80 font-serif uppercase leading-tight transition-transform duration-700 ease-out ${ink} ${
        current ? (good ? "border-success shadow-[0_0_18px_rgba(29,237,131,0.35)]" : "border-primary shadow-[0_0_18px_rgba(247,80,73,0.35)]") : edge
      }`}
      style={{ width: w, height: w * ASPECT, transform: to, "--to": to, animation: "card-in 0.9s ease-out", fontSize: Math.max(9, w / 11) }}
    >
      <div className="scanlines absolute inset-0 pointer-events-none" />
      <div className="relative flex-1 min-h-0 px-[0.45em] py-[0.3em] flex flex-col overflow-hidden tracking-wide">
        <p className="flex justify-between items-center gap-1 font-semibold">
          <span>SUJ-{String(person.id).padStart(3, "0")}</span>
          {current ? (
            <span
              className={`inline-flex items-center px-[0.2em] py-[0.1em] animate-blink ${good ? "bg-success" : "bg-primary"} text-black`}
              title="Observé"
            >
              <UserIcon />
            </span>
          ) : (
            <span className="opacity-70">{met}</span>
          )}
        </p>
        <p className="opacity-70" style={{ fontSize: "0.85em" }}>
          T+{formatShort(person.seconds)}
          {person.visits > 1 ? ` · V×${person.visits}` : ""}
        </p>
        {facts.slice(0, 3).map((f) => (
          <p key={f.label} style={{ fontSize: "0.85em" }}>
            {f.good ? "+" : "−"} {f.label}
          </p>
        ))}
        <p className="mt-auto font-bold truncate">▶ {verdict}</p>
      </div>
    </article>
  );
}

/**
 * Grid cells over the screen, minus the eye's area (with a margin), ordered
 * by distance to the eye: cell 0 is the closest. Shrinks cards when there are
 * more people than cells.
 */
function placeCards(count, { w: W, h: H }, rect, blocked = []) {
  const px = (r) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H });
  const eye = px(rect);
  const keepOut = [eye, ...blocked.map(px)];
  const ex = eye.x + eye.w / 2;
  const ey = eye.y + eye.h / 2;
  let best = null;
  for (const s of SCALES) {
    const cw = Math.max(80, Math.min(170, H * 0.13)) * s;
    const ch = cw * ASPECT;
    const gap = cw * 0.08;
    const margin = gap * 2;
    const cols = Math.floor((W - gap) / (cw + gap));
    const rows = Math.floor((H - gap) / (ch + gap));
    // Center the grid on the screen.
    const ox = (W - (cols * (cw + gap) - gap)) / 2;
    const oy = (H - (rows * (ch + gap) - gap)) / 2;
    const cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = ox + c * (cw + gap);
        const y = oy + r * (ch + gap);
        const hit = keepOut.some((b) => x < b.x + b.w + margin && x + cw > b.x - margin && y < b.y + b.h + margin && y + ch > b.y - margin);
        if (!hit) cells.push({ x, y, d: Math.hypot(x + cw / 2 - ex, y + ch / 2 - ey) });
      }
    }
    cells.sort((a, b) => a.d - b.d);
    best = { w: cw, cells };
    if (cells.length >= count) break;
  }
  return best;
}

function freeLabelPos(rect) {
  // In the larger free side, vertically centered.
  const right = 1 - (rect.x + rect.w);
  return right >= rect.x
    ? { left: `${(rect.x + rect.w + right / 2) * 100}%`, top: "50%", transform: "translate(-50%, -50%)" }
    : { left: `${(rect.x / 2) * 100}%`, top: "50%", transform: "translate(-50%, -50%)" };
}

/** Lucide "user" icon (ISC licence, lucide.dev), inlined: one icon isn't
 *  worth the dependency. Sized to the card's text, drawn in currentColor. */
function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}
