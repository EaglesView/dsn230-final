import { useLayoutEffect, useRef } from "react";

/**
 * "BIG BROTHER" at the top of the screen, in the same box and place as the
 * NO PHONE line (which replaces it while a phone is out). Reports where it
 * is (fractions of the screen) so the wall keeps its cards clear of it.
 */
export default function BigBrother({ onBox }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !onBox) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      onBox({ x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight });
    };
    const ro = new ResizeObserver(report);
    ro.observe(el);
    addEventListener("resize", report);
    return () => {
      ro.disconnect();
      removeEventListener("resize", report);
    };
  }, [onBox]);
  return (
    <div className="absolute inset-x-0 top-[4vh] z-30 flex justify-center pointer-events-none font-serif font-bold text-primary">
      <p ref={ref} className="border-y-4 border-primary bg-black px-[4vw] py-[1vh] tracking-[0.25em]" style={{ fontSize: "11vh" }}>
        BIG BROTHER
      </p>
    </div>
  );
}
