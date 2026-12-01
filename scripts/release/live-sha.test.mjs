import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_SHA_STREAK, LIVE_SHA_TRIES, waitForLiveSha } from "./live-sha.mjs";

const reply = (sha) => ({ ok: true, json: async () => ({ sha }) });
const fetchSeq = (shas) => { let i = 0; const calls = []; const f = async (url) => { calls.push(url); return reply(shas[Math.min(i++, shas.length - 1)]); }; f.calls = calls; return f; };
const noWait = { wait: async () => {} };

test("returns live after the streak of matching reads", async () => {
  const fetcher = fetchSeq(["old", "old", "new", "new", "new"]);
  const result = await waitForLiveSha("https://x/api/version", "new", { ...noWait, fetcher });
  assert.deepEqual(result, { live: true, attempts: 5, last: "new" });
});

test("a stale read in the middle resets the streak", async () => {
  const fetcher = fetchSeq(["new", "old", "new", "new", "new"]);
  const result = await waitForLiveSha("https://x/api/version", "new", { ...noWait, fetcher });
  assert.equal(result.attempts, 5);
});

test("stops after the try limit and never throws", async () => {
  const fetcher = fetchSeq(["old"]);
  const waits = [];
  const result = await waitForLiveSha("https://x/api/version", "new", { fetcher, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(result, { live: false, attempts: LIVE_SHA_TRIES, last: "old" });
  assert.equal(fetcher.calls.length, LIVE_SHA_TRIES);
  assert.equal(waits.length, LIVE_SHA_TRIES - 1);
});

test("network errors count as not live", async () => {
  const result = await waitForLiveSha("https://x/api/version", "new", { ...noWait, tries: 3, fetcher: async () => { throw new Error("boom"); } });
  assert.deepEqual(result, { live: false, attempts: 3, last: null });
});

test("each read busts caches with a unique query", async () => {
  const fetcher = fetchSeq(["new"]);
  await waitForLiveSha("https://x/api/version", "new", { ...noWait, fetcher });
  assert.equal(fetcher.calls.length, LIVE_SHA_STREAK);
  assert.equal(new Set(fetcher.calls).size, LIVE_SHA_STREAK);
  assert.ok(fetcher.calls.every((u) => u.startsWith("https://x/api/version?r=")));
});
