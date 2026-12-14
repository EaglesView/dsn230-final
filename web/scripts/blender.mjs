/**
 * Refait l'oeil 3D animé avec Blender (tools/blender/rig_pupil.py), sur
 * Windows, macOS et Linux, sans avoir à taper le chemin de Blender.
 *
 *   cd web && npm run eye:rig            source → blender/RealisticEye_rig.blend
 *                                                + public/models/realistic-eye/RealisticEye.glb
 *   npm run eye:rig -- --check           trouve Blender et affiche sa version, c'est tout
 *
 * Blender est cherché dans cet ordre:
 *   1. la variable BLENDER (chemin complet de l'exécutable), par exemple
 *        PowerShell:  $env:BLENDER="D:\Blender\blender.exe"; npm run eye:rig
 *        bash / zsh:  BLENDER=/opt/blender/blender npm run eye:rig
 *   2. la commande `blender` dans le PATH
 *   3. les dossiers d'installation habituels (Program Files, /Applications,
 *      snap, flatpak)
 *
 * Le fichier source blender/RealisticEye.blend n'est pas modifié.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(web, "..");
const files = {
  script: join(root, "tools", "blender", "rig_pupil.py"),
  source: join(root, "blender", "RealisticEye.blend"),
  rig: join(root, "blender", "RealisticEye_rig.blend"),
  glb: join(web, "public", "models", "realistic-eye", "RealisticEye.glb"),
};

/** Version string if `cmd` runs as Blender, else null. */
function blenderVersion(cmd) {
  const r = spawnSync(cmd, ["--version"], { encoding: "utf8", timeout: 30000 });
  if (r.error || r.status !== 0) return null;
  return /Blender\s+(\d+\.\d+(\.\d+)?)/.exec(r.stdout ?? "")?.[1] ?? null;
}

/** Install folders to try, newest version first when there are several. */
function candidates() {
  const list = [];
  if (process.platform === "win32") {
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
      const foundation = base && join(base, "Blender Foundation");
      if (!foundation || !existsSync(foundation)) continue;
      const versions = readdirSync(foundation)
        .filter((d) => /^Blender/i.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const d of versions) list.push(join(foundation, d, "blender.exe"));
    }
    // Steam
    const steam = process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "Steam", "steamapps", "common", "Blender", "blender.exe");
    if (steam) list.push(steam);
  } else if (process.platform === "darwin") {
    list.push("/Applications/Blender.app/Contents/MacOS/Blender");
    list.push(join(homedir(), "Applications", "Blender.app", "Contents", "MacOS", "Blender"));
  } else {
    list.push("/snap/bin/blender");
    list.push("/var/lib/flatpak/exports/bin/org.blender.Blender");
    list.push(join(homedir(), ".local", "share", "flatpak", "exports", "bin", "org.blender.Blender"));
  }
  return list.filter((p) => existsSync(p));
}

function findBlender() {
  if (process.env.BLENDER) {
    const v = blenderVersion(process.env.BLENDER);
    if (v) return { cmd: process.env.BLENDER, version: v };
    console.error(`BLENDER=${process.env.BLENDER} ne lance pas Blender. Vérifier le chemin.`);
    process.exit(1);
  }
  for (const cmd of ["blender", ...candidates()]) {
    const v = blenderVersion(cmd);
    if (v) return { cmd, version: v };
  }
  return null;
}

const found = findBlender();
if (!found) {
  const where = {
    win32: 'Installer Blender (https://www.blender.org/download/), ou indiquer son chemin:\n  $env:BLENDER="C:\\chemin\\vers\\blender.exe"; npm run eye:rig',
    darwin: "Installer Blender dans /Applications (https://www.blender.org/download/), ou indiquer son chemin:\n  BLENDER=/chemin/vers/Blender npm run eye:rig",
  }[process.platform] ?? "Installer Blender (paquet, snap, flatpak ou https://www.blender.org/download/), ou indiquer son chemin:\n  BLENDER=/chemin/vers/blender npm run eye:rig";
  console.error(`Blender introuvable.\n${where}`);
  process.exit(1);
}
console.log(`Blender ${found.version}  (${found.cmd})`);
if (process.argv.includes("--check")) process.exit(0);

for (const [what, path] of [["script", files.script], ["fichier source", files.source]]) {
  if (!existsSync(path)) {
    console.error(`${what} manquant: ${path}`);
    process.exit(1);
  }
}

console.log("Rig de la pupille et export glTF (une à deux minutes)…");
console.log(`  → ${files.rig}\n  → ${files.glb}  (remplacé)`);
// --python-exit-code 1: sinon Blender quitte avec 0 même si le script plante.
const child = spawn(
  found.cmd,
  ["-b", files.source, "--python-exit-code", "1", "--python", files.script, "--", files.rig, files.glb],
  { cwd: root, stdio: "inherit" },
);
child.on("exit", (code) => {
  if (code === 0) console.log("\nTerminé. Relancer `npm run dev` (ou recharger la page) pour voir le nouvel oeil.");
  else console.error(`\nBlender a échoué (code ${code}). Voir les messages au-dessus.`);
  process.exit(code ?? 1);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
