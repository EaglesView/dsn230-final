import { useEffect, useRef, useState } from "react";

const MIN = 0.1; // smallest eye area, in fractions of the screen
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Setup screen, shown on the projector itself: the projection's edges and a
 * grid, and the eye's area as a rectangle to drag (move) or pull by its
 * corners (resize). Enter saves, Esc cancels. The rest of the screen is the
 * wall of people the eye has met.
 *
 * rect / onSave: { x, y, w, h } in fractions (0..1) of the screen.
 */
export default function LayoutSetup({ rect: initial, onSave, onCancel }) {
  const [rect, setRect] = useState(initial ?? { x: 0.06, y: 0.1, w: 0.5, h: 0.8 });
  const drag = useRef(null);
  const rectRef = useRef(rect);
  rectRef.current = rect;

  useEffect(() => {
    const key = (e) => {
      if (e.key === "Enter") onSave(rectRef.current);
      if (e.key === "Escape") onCancel?.();
    };
    const move = (e) => {
      const d = drag.current;
      if (!d) return;
      const dx = (e.clientX - d.x) / window.innerWidth;
      const dy = (e.clientY - d.y) / window.innerHeight;
      const r = { ...d.rect };
      if (d.mode === "move") {
        r.x = clamp(r.x + dx, 0, 1 - r.w);
        r.y = clamp(r.y + dy, 0, 1 - r.h);
      } else {
        if (d.mode.includes("w")) {
          const nx = clamp(r.x + dx, 0, r.x + r.w - MIN);
          r.w += r.x - nx;
          r.x = nx;
        }
        if (d.mode.includes("e")) r.w = clamp(r.w + dx, MIN, 1 - r.x);
        if (d.mode.includes("n")) {
          const ny = clamp(r.y + dy, 0, r.y + r.h - MIN);
          r.h += r.y - ny;
          r.y = ny;
        }
        if (d.mode.includes("s")) r.h = clamp(r.h + dy, MIN, 1 - r.y);
      }
      setRect(r);
    };
    const up = () => (drag.current = null);
    window.addEventListener("keydown", key);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [onSave, onCancel]);

  const start = (mode) => (e) => {
    e.stopPropagation();
    drag.current = { mode, x: e.clientX, y: e.clientY, rect: rectRef.current };
  };
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const px = (v, total) => Math.round(v * total);

  return (
    <div className="fixed inset-0 z-50 bg-black/85 select-none text-secondary font-mono" role="dialog" aria-label="Réglage de la projection">
      {/* Projection edges + 10 % grid, to line the image up with the wall. */}
      <div className="absolute inset-0 border-4 border-primary pointer-events-none" />
      <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden>
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i} stroke="rgba(94,246,255,0.15)">
            <line x1={`${(i + 1) * 10}%`} y1="0" x2={`${(i + 1) * 10}%`} y2="100%" />
            <line x1="0" y1={`${(i + 1) * 10}%`} x2="100%" y2={`${(i + 1) * 10}%`} />
          </g>
        ))}
        <line x1="50%" y1="0" x2="50%" y2="100%" stroke="rgba(247,80,73,0.4)" />
        <line x1="0" y1="50%" x2="100%" y2="50%" stroke="rgba(247,80,73,0.4)" />
      </svg>

      {/* The eye's area */}
      <div
        className="absolute border-2 border-secondary bg-secondary/10 cursor-move"
        style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
        onPointerDown={start("move")}
      >
        <div className="absolute inset-0 grid place-items-center pointer-events-none text-center">
          <div>
            <p className="font-sans text-2xl tracking-[0.4em] text-secondary">OEIL</p>
            <p className="text-xs text-foreground/70">
              {px(rect.w, window.innerWidth)} × {px(rect.h, window.innerHeight)} px
            </p>
          </div>
        </div>
        {["nw", "ne", "sw", "se"].map((c) => (
          <div
            key={c}
            onPointerDown={start(c)}
            className="absolute w-6 h-6 bg-secondary"
            style={{
              [c.includes("n") ? "top" : "bottom"]: -12,
              [c.includes("w") ? "left" : "right"]: -12,
              cursor: `${c}-resize`,
            }}
          />
        ))}
      </div>

      {/* Instructions: placed in the larger free side so they don't cover the eye. */}
      <div
        className="absolute max-w-sm border border-primary bg-background/90 p-4 text-sm leading-relaxed"
        style={rect.x + rect.w / 2 < 0.5 ? { right: 24, bottom: 24 } : { left: 24, bottom: 24 }}
      >
        <p className="font-sans tracking-[0.25em] text-primary mb-2">RÉGLAGE DE LA PROJECTION</p>
        <p className="text-foreground/80">Le cadre rouge = les bords de l'image projetée.</p>
        <p className="text-foreground/80">Glisser le rectangle : déplacer l'oeil. Coins : redimensionner.</p>
        <p className="text-foreground/80">Le reste de l'écran accueille les personnes rencontrées.</p>
        <p className="mt-2 text-secondary">
          Entrée = valider{onCancel ? " · Échap = annuler" : ""} · F11 = plein écran · L = rouvrir plus tard
        </p>
        <div className="mt-3 flex gap-2 font-sans text-xs tracking-widest">
          <button className="border border-secondary px-3 py-1.5 hover:bg-secondary hover:text-background" onClick={() => onSave(rect)}>
            VALIDER
          </button>
          <button className="border border-primary/60 px-3 py-1.5 hover:bg-primary/20" onClick={() => onSave({ x: 0, y: 0, w: 1, h: 1 })}>
            OEIL PLEIN ÉCRAN
          </button>
          {onCancel && (
            <button className="border border-foreground/30 px-3 py-1.5 hover:bg-foreground/10" onClick={onCancel}>
              ANNULER
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
