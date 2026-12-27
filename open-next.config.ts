import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";
import { withFilter } from "@opennextjs/cloudflare/overrides/tag-cache/tag-cache-filter";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";
import { reachesTagDatabase } from "./cloudflare/opennext/tag-cache-filter";

// Next.js data cache (unstable_cache) lives in R2; the per-user tier and
// subscription tags are tracked in D1. Revalidation runs in-process through the
// WORKER_SELF_REFERENCE binding, which is enough for Localley's traffic.
// Push DQ3: a per-colo Cache API copy sits in front of R2, so a warm data-cache read
// skips the R2 round trip. The D1 tag cache is still checked on a hit
// (bypassTagCacheOnCacheHit stays false), but only for tags that pass reachesTagDatabase: public lists
// ("spots", "cities", weekly trends) and path tags make no D1 trip and refresh on their own timer.
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
  tagCache: withFilter({ tagCache: d1NextTagCache, filterFn: reachesTagDatabase }),
  queue: memoryQueue,
});
