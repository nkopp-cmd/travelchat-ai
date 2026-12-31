// Deploy skew guard (push-localley AF4). Workers static assets belong to one Worker version. Right after a promote,
// pages rendered by the previous version (edge-cached HTML, open tabs that lazy-load a route) still ask for the previous
// build's hashed /_next/static chunks; the new version did not have them, so they returned 404 (ChunkLoadError) for
// about a minute on 2026-11-17. Each release therefore also uploads the previous release's chunks. Hashed names never
// collide with different content, and the new build's own files always win.
// Since 2026-12-31 (10WH) every release that was live in the last KEEP_MS is carried, not only the last one: the shared
// page copies (cloudflare/opennext/shared-pages.ts, 48 h) then survive a release. <archive>.json lists the releases with
// their own files (never carried ones), so a file leaves the archive with the last release that owned it.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

// Workers static assets allow 20 000 files per version; stay below with room for growth.
export const MAX_ASSET_FILES = 19_000;
// The page copies live 48 h; two hours of reserve for a page opened at the end.
export const KEEP_MS = 50 * 3600_000;

/** Relative paths of all files below dir (empty when dir is missing). */
export function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)))
    .sort();
}

const listPath = (archiveDir) => `${archiveDir}.json`;

/** [{ id, until, files }], newest first; `until` is null for the live release, else the time it was replaced. */
export function readReleases(archiveDir) {
  try {
    const releases = JSON.parse(readFileSync(listPath(archiveDir), "utf8"));
    if (Array.isArray(releases) && releases.every((release) => Array.isArray(release?.files))) return releases;
  } catch { /* no list yet, or a damaged one */ }
  // An archive from before the list: its files are carried, but no page copy of an unnamed release is trusted.
  const files = listFiles(archiveDir);
  return files.length ? [{ id: null, until: null, files }] : [];
}

function writeReleases(archiveDir, releases) {
  mkdirSync(path.dirname(archiveDir), { recursive: true });
  writeFileSync(`${listPath(archiveDir)}.next`, JSON.stringify(releases));
  renameSync(`${listPath(archiveDir)}.next`, listPath(archiveDir));
}

/**
 * Copies files of the archived releases that the new build lacks into staticDir, newest release first, as long as they
 * fit. Never overwrites. Returns { added, skipped, probe, versions }: skipped names the reason nothing was carried, probe
 * is one file that only the previous release has (a JS chunk when there is one) for the after-promote check, and versions
 * are the releases whose files are ALL there.
 */
export function carryPrevious(archiveDir, staticDir, { assetFiles, maxFiles = MAX_ASSET_FILES } = {}) {
  const releases = readReleases(archiveDir);
  if (!releases.length) return { added: 0, skipped: "no-archive", probe: null, versions: [] };
  const room = maxFiles - (assetFiles ?? listFiles(staticDir).length);
  const versions = [];
  let added = 0, probe = null;
  for (const [index, { id, files }] of releases.entries()) {
    const missing = files.filter((file) => !existsSync(path.join(staticDir, file)));
    if (added + missing.length > room) return { added, skipped: index === 0 ? "file-limit" : null, probe, versions };
    if (missing.some((file) => !existsSync(path.join(archiveDir, file)))) continue; // a damaged archive: not this release
    for (const file of missing) {
      mkdirSync(path.dirname(path.join(staticDir, file)), { recursive: true });
      cpSync(path.join(archiveDir, file), path.join(staticDir, file), { errorOnExist: true, force: false });
    }
    added += missing.length;
    if (index === 0) probe = missing.find((file) => /^chunks\/.+\.js$/.test(file)) ?? missing[0] ?? null;
    if (id) versions.push(id);
  }
  return { added, skipped: null, probe, versions };
}

/** After a confirmed promote: adds the live release and its own files, removes releases replaced more than KEEP_MS ago. */
export function archiveRelease(ownDir, archiveDir, id, now = Date.now()) {
  const earlier = readReleases(archiveDir).filter((release) => release.id !== id)
    .map((release) => ({ ...release, until: release.until ?? now }))
    .filter((release) => now - release.until < KEEP_MS);
  const releases = [{ id, until: null, files: listFiles(ownDir) }, ...earlier];
  cpSync(ownDir, archiveDir, { recursive: true });
  writeReleases(archiveDir, releases);
  const owned = new Set(releases.flatMap((release) => release.files));
  for (const file of listFiles(archiveDir)) if (!owned.has(file)) rmSync(path.join(archiveDir, file));
}

/** After a rollback to `id`: the releases after it lose their name, so no page copy that they made is served again. */
export function forgetAfter(archiveDir, id) {
  const releases = readReleases(archiveDir);
  if (!releases.length) return;
  const live = releases.findIndex((release) => release.id === id);
  writeReleases(archiveDir, releases.map((release, index) =>
    index === live ? { ...release, until: null } : live < 0 || index < live ? { ...release, id: null } : release));
}
