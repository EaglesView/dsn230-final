/**
 * Run the eye's behavior machine on the live camera server, in the terminal.
 * Prints each state change and, every 2 s, the signals. No browser needed.
 *
 *   node scripts/fsm-probe.mjs [ws://localhost:8787] [seconds]
 */
import { createSignals, initialMachine, step } from "../src/lib/behavior.js";
import { cameraFrame, perception } from "../src/lib/perception.js";

const url = process.argv[2] ?? "ws://localhost:8787";
const seconds = Number(process.argv[3] ?? 0);
const t0 = performance.now();
const ts = () => ((performance.now() - t0) / 1000).toFixed(1).padStart(6) + "s";

perception.signals = createSignals();
let m = initialMachine(performance.now());
let last = null;
let frames = 0;

const ws = new WebSocket(url);
ws.onopen = () => console.log(`${ts()}  connected to ${url}`);
ws.onclose = () => console.log(`${ts()}  socket closed`);
ws.onerror = (e) => console.log(`${ts()}  socket error ${e.message ?? ""}`);
ws.onmessage = (e) => {
  try {
    last = JSON.parse(e.data);
    cameraFrame(last, performance.now());
    frames++;
  } catch {}
};

let lastPrint = 0;
setInterval(() => {
  const now = performance.now();
  const s = perception.signals.read(now);
  const prev = m.state;
  m = step(m, s, now);
  if (m.state !== prev) console.log(`${ts()}  ${prev} -> ${m.state}`);
  if (now - lastPrint > 2000) {
    lastPrint = now;
    const on = Object.entries(s).filter(([, v]) => v === true).map(([k]) => k).join(" ");
    const raw = last ? `present=${last.present} size=${last.size} count=${last.count}` : "no frames";
    console.log(`${ts()}    [${m.state}] signals: ${on || "-"} | raw: ${raw} | ${frames} frames`);
    frames = 0;
  }
}, 33);
if (seconds) setTimeout(() => process.exit(0), seconds * 1000);
