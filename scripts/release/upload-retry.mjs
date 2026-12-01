// One retry for an OpenNext upload that died before it reached Cloudflare.
// Release 7a63445 (2026-11-17) failed with Miniflare ERR_RUNTIME_FAILURE: the local workerd runtime (used to read
// the bindings) could not start while the host /tmp quota was full. That is a host fault, not a code fault, and the
// lane gives each commit one attempt, so one bounded retry saves a release. Never retry after a version was created.
// Release 06a852d (2026-11-30) failed in populate-cache.js while it filled the remote R2 incremental cache, before the
// Worker upload started. R2 object writes are idempotent, so that failure is also safe to retry once.
export const UPLOAD_RETRIES = 1;
export const UPLOAD_RETRY_DELAY_MS = 20_000;

export function retryableUpload(result) {
  if (!result || result.status === 0) return false;
  if (/Worker Version ID:/.test(result.stdout ?? "")) return false;
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  return /ERR_RUNTIME_FAILURE|EDQUOT|ENOSPC|populate-cache\.js/.test(text);
}

// The release log keeps one line per failure. The stderr tail alone cut the cause off (06a852d showed only a stack),
// so lead with the first line that names an error, then the tail.
export function uploadFailure(result, tail = 400) {
  const text = (result?.stderr ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "\n");
  const first = text.split("\n").map((line) => line.trim()).find((line) => /error|✘|failed|denied|\b[45]\d\d\b/i.test(line) && !/^at /.test(line));
  const end = text.slice(-tail);
  return first && !end.includes(first) ? `${first.slice(0, 300)} ... ${end}` : end;
}

export async function uploadWithRetry(runUpload, { retries = UPLOAD_RETRIES, delayMs = UPLOAD_RETRY_DELAY_MS, wait, log = console.log } = {}) {
  const pause = wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let result = runUpload();
  for (let attempt = 1; attempt <= retries && retryableUpload(result); attempt++) {
    log(`[release] upload hit a local runtime fault; retry ${attempt}/${retries} in ${Math.round(delayMs / 1000)} s`);
    await pause(delayMs);
    result = runUpload();
  }
  return result;
}
