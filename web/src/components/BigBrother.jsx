import { useLayoutEffect, useRef, useState } from "react";

/**
 * "BIG BROTHER" at the top of the screen, centred on the eye's area (the
 * rectangle chosen at setup), kept fully on screen when the eye sits near
 * an edge. NO PHONE replaces it while a phone is out. Reports where it is
 * (fractions of the screen) so the wall keeps its cards clear of it.
 *
 * centerX: the eye's horizontal centre, 0..1 of the screen width.
 */
export default function BigBrother({ centerX = 0.5, onBox }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  const [W, setW] = useState(innerWidth);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => {
      setWidth(el.offsetWidth);
      setW(innerWidth);
      const r = el.getBoundingClientRect();
      onBox?.({ x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    addEventListener("resize", report);
    return () => {
      ro.disconnect();
      removeEventListener("resize", report);
    };
  }, [onBox, centerX, width]);

  const left = Math.max(0, Math.min(W - width, centerX * W - width / 2));
  return (
    <p
      ref={ref}
      className="absolute top-[4vh] z-30 pointer-events-none whitespace-nowrap border-y-4 border-primary bg-black px-[4vw] py-[1vh] font-serif font-bold text-primary tracking-[0.25em]"
      style={{ left, fontSize: "11vh", visibility: width ? "visible" : "hidden" }}
    >
      {/* Letter spacing also trails the last letter: pad the left to match, so the word is centred. */}
      <span style={{ paddingLeft: "0.25em" }}>BIG BROTHER</span>
    </p>
  );
}
