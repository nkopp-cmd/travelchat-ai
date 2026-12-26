// @vitest-environment node
// Runs the tag cache of the real open-next.config.ts (filter + OpenNext D1 tag cache) on an in-memory SQLite "D1".
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { withFilter } from "@opennextjs/cloudflare/overrides/tag-cache/tag-cache-filter";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import openNextConfig from "../open-next.config";
import { reachesTagDatabase } from "../cloudflare/opennext/tag-cache-filter";

const CONTEXT = Symbol.for("__cloudflare-context__");
const globals = globalThis as unknown as Record<PropertyKey, unknown>;
const PATH_TAGS = ["_N_T_/layout", "_N_T_/spots/layout", "_N_T_/spots/[id]/layout", "_N_T_/spots/[id]/page", "_N_T_/spots/1"];
const USER_TAGS = ["user-tier", "user-tier:user_1", "subscription", "subscription:user_1"];

let sqlite: DatabaseSync;
let trips: unknown[][];
let cache: ReturnType<typeof withFilter>;
let failing = false;

function fakeD1() {
  const prepare = (sql: string) => ({
    bind: (...args: (string | number | null)[]) => ({
      raw: async () => {
        trips.push(args);
        if (failing) throw new Error("D1 is down");
        return sqlite.prepare(sql).all(...args).map((row) => Object.values(row));
      },
      run: () => { trips.push(args); sqlite.prepare(sql).run(...args); },
    }),
  });
  return { prepare, batch: async (statements: { run: () => void }[]) => statements.forEach((s) => s.run()) };
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE revalidations (tag TEXT NOT NULL, revalidatedAt INTEGER NOT NULL, stale INTEGER, expire INTEGER default NULL, UNIQUE(tag) ON CONFLICT REPLACE)");
  trips = [];
  failing = false;
  globals[CONTEXT] = { env: { NEXT_TAG_CACHE_D1: fakeD1() }, ctx: {}, cf: {} };
  globals.openNextConfig = {};
  const configured = openNextConfig.default.override?.tagCache;
  cache = (typeof configured === "function" ? configured() : configured) as unknown as typeof cache;
});

afterEach(() => {
  sqlite.close();
  delete globals[CONTEXT];
  delete globals.openNextConfig;
});

describe("tag cache filter", () => {
  // The paid tier depends on this: dropping one of these tags leaves a paying or cancelled customer on the old tier.
  it.each(USER_TAGS)("writes %s to D1 and sees the change on the next read", async (tag) => {
    const cachedAt = Date.now() - 1000;
    expect(await cache.isStale?.([tag, ...PATH_TAGS], cachedAt)).toBe(false);
    // The shape revalidateTag(tag, "default") sends: stale now, no expiry.
    await cache.writeTags([{ tag, stale: Date.now() }]);
    expect(sqlite.prepare("SELECT count(*) AS n FROM revalidations").get()).toEqual({ n: 1 });
    expect(await cache.isStale?.([tag, ...PATH_TAGS], cachedAt)).toBe(true);
    // An immediate expiry ({ expire: 0 }) must also arrive.
    await cache.writeTags([{ tag, expire: Date.now() }]);
    expect(await cache.hasBeenRevalidated([tag, ...PATH_TAGS], cachedAt)).toBe(true);
  });

  it("asks D1 for the two tier tags of a getUserTier read, without the path tags", async () => {
    await cache.hasBeenRevalidated(["user-tier", "user-tier:user_1", ...PATH_TAGS], Date.now());
    expect(trips).toHaveLength(1);
    expect(trips[0].map((key) => String(key).split("/").pop())).toEqual(["user-tier", "user-tier:user_1"]);
  });

  it.each([[["spots"]], [["spots", "cities"]], [["weekly-social-trends"]], [[]]])("makes no D1 trip for public tags %j", async (tags) => {
    const all = [...tags, ...PATH_TAGS];
    expect(await cache.hasBeenRevalidated(all, 1)).toBe(false);
    expect(await cache.isStale?.(all, 1)).toBe(false);
    expect(await cache.getLastRevalidated(all)).toBe(0);
    await cache.writeTags(all);
    expect(trips).toEqual([]);
  });

  it("lets unknown tags and near matches reach D1", () => {
    for (const tag of ["new-feature", "spots:1", "cities-x", "user-tier:spots", "itineraries"]) {
      expect(reachesTagDatabase(tag)).toBe(true);
      expect(reachesTagDatabase({ tag })).toBe(true);
    }
  });

  it("still serves the cached value when D1 is down", async () => {
    failing = true;
    expect(await cache.hasBeenRevalidated(["user-tier:user_1"], 1)).toBe(false);
    expect(trips).toHaveLength(1);
  });

  it("no code calls revalidatePath, because the filter drops path tags", () => {
    const root = path.resolve(__dirname, "..");
    const callers = ["app", "lib", "components", "cloudflare"].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => path.join(dir, file))
        .filter((file) => /\brevalidatePath\s*\(/.test(readFileSync(path.join(root, file), "utf8"))));
    expect(callers).toEqual([]);
  });
});
