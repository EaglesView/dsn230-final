import legendUrl from "../assets/legend.svg";

export const LEGEND_ASPECT = 259 / 848; // height / width of legend.svg

/**
 * The pictograms (eye, thumbs-down, hand, phone, touch) right under the
 * eye's area, as wide as it. The SVG is drawn in black, which would vanish
 * on the projection: it's used as a stencil (CSS mask) filled with the
 * project's red (primary) instead.
 *
 * box: { x, y, w, h } in fractions of the screen (see legendBox).
 */
export default function Legend({ box }) {
  return (
    <div
      aria-hidden
      className="absolute pointer-events-none bg-primary"
      style={{
        left: `${box.x * 100}%`,
        top: `${box.y * 100}%`,
        width: `${box.w * 100}%`,
        height: `${box.h * 100}%`,
        maskImage: `url(${legendUrl})`,
        maskSize: "100% 100%",
        maskRepeat: "no-repeat",
        WebkitMaskImage: `url(${legendUrl})`,
        WebkitMaskSize: "100% 100%",
        WebkitMaskRepeat: "no-repeat",
      }}
    />
  );
}

/** Where the legend goes: under the eye, its width; slid up over the eye's
 *  bottom if there's no room left below. Fractions of a W x H screen. */
export function legendBox(rect, W, H) {
  const h = (rect.w * W * LEGEND_ASPECT) / H;
  return { x: rect.x, y: Math.min(rect.y + rect.h, 1 - h), w: rect.w, h };
}
