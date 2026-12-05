// Starts a Cloudflare quick tunnel to the local server.
// Finds cloudflared even if this terminal was opened before it was installed
// (Windows only updates PATH for newly started programs).
import { execSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";

const PORT = process.env.PORT ?? 3001;

function findCloudflared() {
  try {
    execSync(process.platform === "win32" ? "where cloudflared" : "which cloudflared", { stdio: "ignore" });
    return "cloudflared";
  } catch {}
  const candidates = [
    "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
    "C:\\Program Files\\cloudflared\\cloudflared.exe",
  ];
  return candidates.find((p) => existsSync(p));
}

const exe = findCloudflared();
if (!exe) {
  console.error(
    "\ncloudflared is not installed. Install it with:\n  winget install --id Cloudflare.cloudflared\nthen run this again.\n",
  );
  process.exit(1);
}

const child = spawn(exe, ["tunnel", "--no-autoupdate", "--url", `http://localhost:${PORT}`], {
  stdio: ["ignore", "pipe", "pipe"],
});

// cloudflared logs a lot; pass it through, but make the public URL impossible to miss.
let announced = false;
const onData = (buf) => {
  const text = buf.toString();
  process.stdout.write(text);
  const url = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url && !announced) {
    announced = true;
    console.log(`\n  ==================================================\n   Your site is live at:\n   ${url}\n  ==================================================\n`);
  }
};
child.stdout.on("data", onData);
child.stderr.on("data", onData);
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill());
