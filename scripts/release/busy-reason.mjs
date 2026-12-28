// Why run-heavy.sh refused a build with exit 75. The release said "no build slot" for every cause, but on 2026-12-23
// (1a0f614) a slot was free: the agents' service was over its memory limit. The lane reports only our last line, so
// that line must name the cause.
import { spawn } from "node:child_process";

const TAIL = 64 * 1024;

export function busyReason(output) {
  const text = String(output ?? "");
  // "Insufficient disk" stays: Gravity's failure-class.mjs reads it as a full disk, not as a busy host.
  const disk = /Insufficient disk for heavy work: (\S+ has \d+ MiB free, less than \d+ GiB)/.exec(text);
  if (disk) return `Insufficient disk: ${disk[1]}`;
  if (/no free build slot/.test(text)) return "host busy: both build slots are in use";
  const last = (pattern) => [...text.matchAll(pattern)].at(-1);
  const service = last(/CRITICAL: (\S+)\.service has sustained memory pressure/g);
  if (service) {
    const use = last(new RegExp(`${service[1].replace(/[^\w-]/g, "\\$&")}\\.service: (\\d+) MiB, MemoryHigh=(\\d+) bytes`, "g"));
    return `host busy: ${service[1]} is at its memory limit${use ? ` (${use[1]} of ${Math.round(use[2] / 1048576)} MiB)` : ""}`;
  }
  const critical = last(/CRITICAL: ([^\n;]+)/g);
  if (critical) return `host busy: ${critical[1].trim()}`;
  return "host busy: cause not reported by run-heavy";
}

// Run a command with live output and keep the end of its stderr, where run-heavy.sh writes the cause.
export function runKeepingStderr(argv, { env = process.env, out = process.stderr } = {}) {
  return new Promise((resolve) => {
    let stderr = "";
    const child = spawn(argv[0], argv.slice(1), { env, stdio: ["inherit", "inherit", "pipe"] });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { out.write(chunk); stderr = (stderr + chunk).slice(-TAIL); });
    child.on("error", (error) => resolve({ status: null, stderr: `${stderr}\n${error.message}` }));
    child.on("close", (status) => resolve({ status, stderr }));
  });
}
