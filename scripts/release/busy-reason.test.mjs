import { test } from "node:test";
import assert from "node:assert/strict";
import { busyReason, runKeepingStderr } from "./busy-reason.mjs";

test("a service over its memory limit is named (release 1a0f614, 2026-12-23)", () => {
  const log = `  cyberlink-herdr.service: 8635 MiB, MemoryHigh=8589934592 bytes, memory stall=99.36%
CRITICAL: cyberlink-herdr.service has sustained memory pressure; recover the service before heavy work.
Waiting for critical host pressure to clear within the admission deadline.
  cyberlink-herdr.service: 9038 MiB, MemoryHigh=8589934592 bytes, memory stall=99.99%
CRITICAL: cyberlink-herdr.service has sustained memory pressure; recover the service before heavy work.
HEAVY_SLOT_BUSY: host pressure did not clear after 841 s (HEAVY_LOCK_WAIT_SECONDS=840, HEAVY_SLOTS=2); retry later.`;
  assert.equal(busyReason(log), "host busy: cyberlink-herdr is at its memory limit (9038 of 8192 MiB)");
});

test("a full disk keeps the words that Gravity reads", () => {
  const log = "Insufficient disk for heavy work: / has 2903 MiB free, less than 5 GiB (HEAVY_MIN_FREE_GB). Preserve data";
  assert.equal(busyReason(log), "Insufficient disk: / has 2903 MiB free, less than 5 GiB");
});

test("used slots, other host causes and an unknown cause", () => {
  assert.match(busyReason("HEAVY_SLOT_BUSY: no free build slot after 840 s"), /both build slots are in use/);
  assert.equal(busyReason("CRITICAL: less than 2 GiB memory is available; do not start a build."),
    "host busy: less than 2 GiB memory is available");
  assert.match(busyReason(""), /cause not reported/);
});

test("the command's stderr is shown and kept, with its exit code", async () => {
  let shown = "";
  const result = await runKeepingStderr([process.execPath, "-e", "console.error('no free build slot'); process.exit(75)"],
    { out: { write: (text) => { shown += text; } } });
  assert.equal(result.status, 75);
  assert.match(result.stderr, /no free build slot/);
  assert.equal(shown, result.stderr);
  assert.equal((await runKeepingStderr(["/no/such/program"])).status, null);
});
