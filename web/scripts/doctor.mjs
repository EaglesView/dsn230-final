/**
 * Vérification rapide avant la présentation (Windows, Linux, macOS).
 *   cd web && npm run doctor
 *   npm run doctor -- --cameras     (essaie aussi d'ouvrir les caméras, ~10 s)
 * Ne change rien: dit seulement ce qui manque et comment le réparer.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const cam = join(web, "..", "tools", "camera");
const win = process.platform === "win32";
const py = join(cam, ".venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
const pip = win ? "tools\\camera\\.venv\\Scripts\\pip" : "tools/camera/.venv/bin/pip";

let fails = 0, warns = 0;
const ok = (m) => console.log(`  \x1b[32mOK\x1b[0m    ${m}`);
const warn = (m, fix) => { warns++; console.log(`  \x1b[33mATTN\x1b[0m  ${m}${fix ? `\n        → ${fix}` : ""}`); };
const fail = (m, fix) => { fails++; console.log(`  \x1b[31mÉCHEC\x1b[0m ${m}${fix ? `\n        → ${fix}` : ""}`); };
const title = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);
const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: "utf8", timeout: 60000, shell: false, ...opts });
const pyRun = (code) => run(py, ["-c", code], { cwd: cam });

// ---------------------------------------------------------------- Node / web
title("Affichage (web/)");
const [maj, min] = process.versions.node.split(".").map(Number);
if (maj > 22 || (maj === 22 && min >= 12) || (maj === 20 && min >= 19)) ok(`Node ${process.versions.node}`);
else fail(`Node ${process.versions.node} trop vieux (Vite 8 veut 20.19+ ou 22.12+)`, "installer Node LTS: https://nodejs.org");

if (existsSync(join(web, "node_modules", "vite")) && existsSync(join(web, "node_modules", "three"))) ok("dépendances installées");
else fail("web/node_modules manque", "cd web && npm install");

const t = run(process.execPath, ["--test", "test/*.test.mjs"], { cwd: web, timeout: 120000 });
const pass = /# pass (\d+)/.exec(t.stdout ?? "")?.[1], failN = /# fail (\d+)/.exec(t.stdout ?? "")?.[1];
if (t.status === 0) ok(`tests de la machine à états (${pass} réussis)`);
else fail(`tests: ${failN ?? "?"} en échec`, "cd web && npm test  (pour voir le détail)");

// ---------------------------------------------------------------- Python
title("Serveur caméra (tools/camera/)");
if (!existsSync(py)) {
  fail("environnement Python absent (.venv)", win
    ? "py -m venv tools\\camera\\.venv  puis  tools\\camera\\.venv\\Scripts\\pip install -r tools\\camera\\requirements.txt"
    : "python3 -m venv tools/camera/.venv && tools/camera/.venv/bin/pip install -r tools/camera/requirements.txt");
} else {
  const v = pyRun("import sys; print('%d.%d.%d' % sys.version_info[:3])");
  ok(`Python ${v.stdout.trim()} (${py})`);
  for (const [mod, label, req] of [
    ["cv2", "OpenCV", true], ["numpy", "numpy", true], ["aiohttp", "aiohttp", true],
    ["serial", "pyserial (capteur de toucher)", true], ["mediapipe", "MediaPipe (doigt d'honneur, yeux fermés)", false],
  ]) {
    const r = pyRun(`import ${mod}; print(getattr(${mod}, '__version__', '?'))`);
    if (r.status === 0) ok(`${label} ${r.stdout.trim()}`);
    else if (req) fail(`${label} manque`, `${pip} install -r tools/camera/requirements.txt`);
    else fail(`${label} manque: PAS de détection du doigt d'honneur`,
      `${pip} install -r tools/camera/requirements-eyes.txt  puis  ${pip} install --no-deps "mediapipe>=0.10.30"`);
  }
  const c = run(py, ["-m", "py_compile", ...["server.py", "people.py", "object_detect.py", "hands_detect.py", "eyes_detect.py", "touch_serial.py"]], { cwd: cam });
  if (c.status === 0) ok("scripts Python lisibles");
  else fail("erreur dans un script Python", c.stderr.trim().split("\n").pop());

  // Middle finger: the gesture rule on synthetic hands (no camera needed).
  const h = run(py, ["hands_detect.py"], { cwd: cam });
  const lines = (h.stdout ?? "").split("\n");
  const want = { "middle only": "True", "open hand": "False", fist: "False", "peace sign": "False" };
  const good = Object.entries(want).every(([k, v]) => lines.some((l) => l.startsWith(k) && l.trim().endsWith(v)));
  if (h.status === 0 && good) ok("doigt d'honneur: règle du geste OK");
  else fail("doigt d'honneur: la règle du geste ne répond pas comme prévu", "cd tools/camera && .venv python hands_detect.py");
}

title("Modèles");
for (const m of ["face_detection_yunet_2023mar.onnx", "object_detection_nanodet_2022nov.onnx",
  "face_recognition_sface_2021dec.onnx", "hand_landmarker.task", "face_landmarker.task"]) {
  if (existsSync(join(cam, "models", m))) ok(m);
  else fail(`${m} manque`, "git pull (les modèles sont dans le dépôt)");
}
if (existsSync(join(web, "public", "models", "realistic-eye", "RealisticEye.glb"))) ok("RealisticEye.glb");
else fail("web/public/models/realistic-eye/RealisticEye.glb manque", "git pull");

// ---------------------------------------------------------------- Touch sensor
title("Capteur de toucher (Adafruit, USB)");
if (existsSync(py)) {
  const r = pyRun(
    "from serial.tools import list_ports\n" +
    "for p in list_ports.comports():\n" +
    "  print(f'{p.device}|{p.vid or 0}|{p.description} {p.manufacturer or \"\"} {p.product or \"\"}')");
  if (r.status !== 0) warn("impossible de lister les ports série (pyserial?)");
  else {
    const ports = r.stdout.trim().split("\n").filter(Boolean).map((l) => l.split("|"));
    const usb = ports.filter(([, vid]) => Number(vid) > 0); // skip the 32 legacy /dev/ttyS*
    const ada = ports.find(([, vid, d]) => Number(vid) === 0x239a || /adafruit|circuitpython/i.test(d));
    if (ada) ok(`carte trouvée: ${ada[0]} (${ada[2].trim()})`);
    else warn(`aucune carte Adafruit branchée${usb.length ? ` (ports USB vus: ${usb.map((p) => p[0]).join(", ")})` : ""}`,
      "brancher la Circuit Playground (câble USB de données, pas seulement de charge), téléverser firmware/touch_sensor/touch_sensor.ino, fermer le moniteur série de l'IDE Arduino");
  }
}

// ---------------------------------------------------------------- Cameras
if (process.argv.includes("--cameras") && existsSync(py)) {
  title("Caméras");
  const r = run(py, ["server.py", "--list"], { cwd: cam, timeout: 60000 });
  const out = `${r.stdout}${r.stderr}`.trim();
  if (r.status === 0 && out) out.split("\n").forEach((l) => console.log(`        ${l}`));
  else warn("aucune caméra listée", "brancher la caméra USB, puis npm run camera -- --list");
}

// ---------------------------------------------------------------- Ports
title("Ports réseau");
const free = (port) => new Promise((res) => {
  const s = createServer().once("error", () => res(false)).once("listening", () => s.close(() => res(true)));
  s.listen(port, "127.0.0.1");
});
for (const [port, what] of [[8787, "serveur caméra"], [5173, "affichage (vite)"]]) {
  if (await free(port)) ok(`${port} libre (${what})`);
  else warn(`${port} déjà utilisé: ${what} déjà lancé? (sinon un autre programme le prend)`);
}

// ---------------------------------------------------------------- Summary
console.log("");
if (fails) console.log(`\x1b[31m${fails} problème(s)\x1b[0m, ${warns} avertissement(s). Réparer les ÉCHEC avant la présentation.`);
else console.log(`\x1b[32mTout est prêt\x1b[0m${warns ? ` (${warns} avertissement(s))` : ""}. Lancer: npm run camera  puis  npm run dev`);
if (!process.argv.includes("--cameras")) console.log("(npm run doctor -- --cameras pour vérifier aussi les caméras)");
process.exit(fails ? 1 : 0);
