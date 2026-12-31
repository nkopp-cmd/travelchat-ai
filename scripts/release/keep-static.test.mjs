import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { archiveRelease, carryPrevious, forgetAfter, KEEP_MS, listFiles, readReleases } from "./keep-static.mjs";

function tree(root, files) {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  }
}

function scratch(t) {
  // Disk-backed scratch next to the test, not the RAM-backed /tmp.
  const root = mkdtempSync(path.join(import.meta.dirname, ".keep-static-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("previous chunks are added, the new build's files are never overwritten", (t) => {
  const root = scratch(t);
  const archive = path.join(root, "archive"), live = path.join(root, "static");
  tree(archive, { "chunks/old-aaa.js": "old", "chunks/shared-bbb.js": "previous copy", "css/old.css": "c" });
  tree(live, { "chunks/new-ccc.js": "new", "chunks/shared-bbb.js": "new copy" });
  assert.deepEqual(carryPrevious(archive, live), { added: 2, skipped: null, probe: "chunks/old-aaa.js", versions: [] });
  assert.deepEqual(listFiles(live), ["chunks/new-ccc.js", "chunks/old-aaa.js", "chunks/shared-bbb.js", "css/old.css"]);
  assert.equal(readFileSync(path.join(live, "chunks/shared-bbb.js"), "utf8"), "new copy");
});

test("first release (no archive) and the file limit carry nothing", (t) => {
  const root = scratch(t);
  const live = path.join(root, "static");
  tree(live, { "a.js": "a" });
  assert.deepEqual(carryPrevious(path.join(root, "missing"), live), { added: 0, skipped: "no-archive", probe: null, versions: [] });
  const archive = path.join(root, "archive");
  tree(archive, { "b.js": "b", "c.js": "c" });
  assert.deepEqual(carryPrevious(archive, live, { assetFiles: 9, maxFiles: 10 }), { added: 0, skipped: "file-limit", probe: null, versions: [] });
  assert.deepEqual(listFiles(live), ["a.js"]);
});

const HOUR = 3600_000;

/** One release as production.mjs does it: build (own files, then carried ones), promote, archive. */
function release(root, id, files, now, options) {
  const archive = path.join(root, "archive"), own = path.join(root, `own-${id}`), live = path.join(root, `live-${id}`);
  tree(own, files); tree(live, files);
  const carried = carryPrevious(archive, live, options);
  archiveRelease(own, archive, id, now);
  return { ...carried, live: listFiles(live) };
}

test("every release that was live in the last 50 hours is carried and named; an older one leaves with its files", (t) => {
  const root = scratch(t);
  release(root, "v1", { "chunks/one.js": "1", "chunks/same.js": "s" }, 0);
  const second = release(root, "v2", { "chunks/two.js": "2", "chunks/same.js": "s" }, 100 * HOUR); // v1 was live for 100 h
  assert.deepEqual([second.versions, second.live], [["v1"], ["chunks/one.js", "chunks/same.js", "chunks/two.js"]]);
  const third = release(root, "v3", { "chunks/three.js": "3" }, 101 * HOUR);
  assert.deepEqual([third.versions, third.added, third.probe], [["v2", "v1"], 3, "chunks/same.js"]);
  // 50 hours after v2 took over, v1 goes. A file that v2 also owns stays.
  release(root, "v4", { "chunks/four.js": "4" }, 100 * HOUR + KEEP_MS);
  assert.deepEqual(readReleases(path.join(root, "archive")).map((entry) => entry.id), ["v4", "v3", "v2"]);
  assert.deepEqual(listFiles(path.join(root, "archive")), ["chunks/four.js", "chunks/same.js", "chunks/three.js", "chunks/two.js"]);
});

test("a release is named only when all its files are there: file limit and damaged archive", (t) => {
  const root = scratch(t);
  release(root, "v1", { "1a.js": "1", "1b.js": "1" }, 0);
  release(root, "v2", { "2.js": "2" }, HOUR);
  const tight = release(root, "v3", { "3.js": "3" }, 2 * HOUR, { assetFiles: 8, maxFiles: 10 });
  assert.deepEqual([tight.versions, tight.skipped, tight.live], [["v2"], null, ["2.js", "3.js"]]);
  rmSync(path.join(root, "archive/2.js"));
  assert.deepEqual(release(root, "v4", { "4.js": "4" }, 3 * HOUR).versions, ["v3", "v1"]);
});

test("after a rollback the version that was taken back is never named again, its files stay for open tabs", (t) => {
  const root = scratch(t), archive = path.join(root, "archive");
  release(root, "good", { "good.js": "g" }, 0);
  release(root, "bad", { "bad.js": "b" }, HOUR);
  forgetAfter(archive, "good");
  const next = release(root, "fixed", { "fixed.js": "f" }, 2 * HOUR);
  assert.deepEqual([next.versions, next.live], [["good"], ["bad.js", "fixed.js", "good.js"]]);
  // An unknown target: no name is trusted.
  forgetAfter(archive, "unknown");
  assert.deepEqual(release(root, "later", { "later.js": "l" }, 3 * HOUR).versions, []);
});

test("an archive from before the list is carried without a name, and the list is not one of its files", (t) => {
  const root = scratch(t), archive = path.join(root, "archive");
  tree(archive, { "chunks/legacy.js": "x" });
  const first = release(root, "v1", { "1.js": "1" }, 0);
  assert.deepEqual([first.versions, first.probe], [[], "chunks/legacy.js"]);
  assert.ok(existsSync(`${archive}.json`));
  assert.deepEqual(listFiles(archive), ["1.js", "chunks/legacy.js"]);
});
