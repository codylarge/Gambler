// Runs automatically before `npm run dev` / `npm run share`.
// On Windows, `tsx watch` can leave the server running after Ctrl+C or after the
// terminal closes, which blocks the port for the next run. If the port is held by
// a leftover server *from this project*, stop it. Anything else is left alone.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT ?? 3001);
const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (process.platform !== "win32") process.exit(0);

function ps(command) {
  return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
  }).trim();
}

// Find the process listening on the port, plus its parent (the `tsx watch` wrapper).
const json = ps(`
  $c = Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c) { exit 0 }
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
  $pp = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
  @{ pid = $p.ProcessId; cmd = $p.CommandLine; parentPid = $pp.ProcessId; parentCmd = $pp.CommandLine } | ConvertTo-Json -Compress
`);
if (!json) process.exit(0); // port is free

const holder = JSON.parse(json);
const isOurs = (cmd) =>
  typeof cmd === "string" &&
  cmd.toLowerCase().includes(projectDir.toLowerCase()) &&
  cmd.includes("tsx");

if (isOurs(holder.cmd)) {
  const pids = [holder.pid];
  if (isOurs(holder.parentCmd)) pids.push(holder.parentPid);
  ps(`Stop-Process -Id ${pids.join(",")} -Force -ErrorAction SilentlyContinue`);
  console.log(`Stopped a leftover Gambler server that was still using port ${PORT}.`);
} else {
  console.warn(`Warning: port ${PORT} is in use by another program (PID ${holder.pid}):\n  ${holder.cmd}`);
}
