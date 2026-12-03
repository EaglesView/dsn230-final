import { useEffect, useMemo, useRef, useState } from "react";
import { peopleStore, photoUrl } from "../lib/people";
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
 */
const ASPECT = 1.62; // card height / width
const SCALES = [1, 0.85, 0.72, 0.6];

export default function PeopleWall({ rect }) {
  const { people, stats, currentId, base, enabled } = peopleStore.use();
  const host = useRef(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    if (host.current) ro.observe(host.current);
    return () => ro.disconnect();
  }, []);

  const ordered = useMemo(() => [...people].sort((a, b) => b.firstSeen - a.firstSeen), [people]);
  const layout = useMemo(() => placeCards(ordered.length, size, rect), [ordered.length, size, rect]);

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
          base={base}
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

function Card({ person, stats = {}, current, base, cell, w }) {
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
      <div className="relative w-full aspect-square overflow-hidden bg-black">
        {base && (
          <img src={photoUrl(base, person)} alt="" className="w-full h-full object-cover" style={{ filter: "grayscale(1) contrast(1.2) brightness(0.9)" }} />
        )}
        <div className="scanlines absolute inset-0" />
        {current && (
          <span className={`absolute top-0.5 left-0.5 px-1 font-semibold tracking-wider animate-blink ${good ? "bg-success" : "bg-primary"} text-black`} style={{ fontSize: "0.8em" }}>
            ◉ OBS
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0 px-[0.45em] py-[0.3em] flex flex-col overflow-hidden tracking-wide">
        <p className="flex justify-between font-semibold">
          <span>SUJ-{String(person.id).padStart(3, "0")}</span>
          <span className="opacity-70">{met}</span>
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
function placeCards(count, { w: W, h: H }, rect) {
  const eye = { x: rect.x * W, y: rect.y * H, w: rect.w * W, h: rect.h * H };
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
        const hit = x < eye.x + eye.w + margin && x + cw > eye.x - margin && y < eye.y + eye.h + margin && y + ch > eye.y - margin;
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
