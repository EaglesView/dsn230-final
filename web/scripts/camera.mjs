/**
 * Start the camera server with its virtual environment's Python, on Windows
 * (.venv\Scripts\python.exe) as on Linux / macOS (.venv/bin/python).
 * Extra arguments go to server.py:  npm run camera -- --camera 1
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "tools", "camera");
const win = process.platform === "win32";
const python = join(dir, ".venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
if (!existsSync(python)) {
  console.error(`No virtual environment at ${join(dir, ".venv")}. Set it up first (tools/camera/README.md).`);
  process.exit(1);
}
const child = spawn(python, ["-u", "server.py", ...process.argv.slice(2)], { cwd: dir, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
