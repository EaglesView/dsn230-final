import { useEffect, useMemo, useRef, useState } from "react";
import { peopleStore, photoUrl } from "../lib/people";
import { dossier, formatDuration, subjectLabel } from "../lib/dossier";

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
const ASPECT = 1.5; // card height / width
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
          className="absolute font-mono text-xs tracking-[0.3em] text-secondary/40 uppercase"
          style={freeLabelPos(rect)}
        >
          Mémoire vide — en attente d'un premier visage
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
        <p className="absolute bottom-2 right-3 font-mono text-[10px] text-foreground/30">
          + {ordered.length - layout.cells.length} en mémoire
        </p>
      )}
    </div>
  );
}

function Card({ person, stats = {}, current, base, cell, w }) {
  const to = `translate(${cell.x}px, ${cell.y}px)`;
  const met = new Date(person.firstSeen).toTimeString().slice(0, 5);
  const chips = [];
  if (stats.reveals) chips.push(`fixé ${formatDuration(stats.longestStare || 0)}`);
  if (stats.touches) chips.push(`touché ×${stats.touches}`);
  if (stats.phones) chips.push("téléphone");
  if (stats.inspected) chips.push("inspecté");
  if (stats.eyesClosed) chips.push(`yeux fermés ×${stats.eyesClosed}`);
  return (
    <article
      className={`absolute top-0 left-0 flex flex-col border bg-background/85 font-mono text-foreground/85 transition-transform duration-700 ease-out ${
        current ? "border-secondary shadow-[0_0_24px_rgba(94,246,255,0.35)]" : "border-primary/40"
      }`}
      style={{
        width: w,
        height: w * ASPECT,
        transform: to,
        "--to": to,
        animation: "card-in 0.9s ease-out",
        fontSize: Math.max(9, w / 17),
      }}
    >
      <div className="relative w-full aspect-square overflow-hidden bg-black">
        {base && (
          <img
            src={photoUrl(base, person)}
            alt=""
            className="w-full h-full object-cover"
            style={{ filter: "grayscale(0.85) contrast(1.15) brightness(0.95)" }}
          />
        )}
        <div className="scanlines absolute inset-0" />
        {current && (
          <span className="absolute top-1 left-1 px-1 bg-secondary text-background font-sans tracking-widest animate-blink" style={{ fontSize: "0.75em" }}>
            EN OBSERVATION
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0 px-[0.6em] py-[0.4em] flex flex-col gap-[0.25em] overflow-hidden">
        <p className="font-sans tracking-[0.15em] text-primary" style={{ fontSize: "0.95em" }}>
          {subjectLabel(person.id).toUpperCase()}
        </p>
        <p className="text-foreground/55" style={{ fontSize: "0.8em" }}>
          vu à {met} · {formatDuration(person.seconds)}
          {person.visits > 1 ? ` · ${person.visits} visites` : ""}
        </p>
        {chips.length > 0 && (
          <p className="text-secondary" style={{ fontSize: "0.78em" }}>
            {chips.join(" · ")}
          </p>
        )}
        <p className="italic text-foreground/80 leading-snug" style={{ fontSize: "0.82em" }}>
          {dossier(person, stats)}
        </p>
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
    const cw = Math.max(110, Math.min(260, H * 0.2)) * s;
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
