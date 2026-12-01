// Stops whatever listens on the local Clapper ports (fork 8560, mainnet proxy 8561, site 5360). Windows + POSIX.
import { execSync } from "node:child_process";
const ports = (process.argv.slice(2).length ? process.argv.slice(2) : ["8560", "8561", "5360"]).map(String);
const win = process.platform === "win32";
const out = execSync(win ? "netstat -ano -p tcp" : "lsof -nP -iTCP -sTCP:LISTEN || true").toString();
const pids = new Set();
for (const line of out.split(/\r?\n/)) {
  const cols = line.trim().split(/\s+/);
  if (win && cols[3] === "LISTENING" && ports.some((p) => cols[1]?.endsWith(":" + p))) pids.add(cols[4]);
  if (!win && ports.some((p) => line.includes(":" + p + " "))) pids.add(cols[1]);
}
for (const pid of pids) {
  if (pid === String(process.pid) || pid === "0") continue;
  try { execSync(win ? `taskkill /F /T /PID ${pid}` : `kill ${pid}`, { stdio: "ignore" }); console.log("stopped", pid); } catch {}
}
