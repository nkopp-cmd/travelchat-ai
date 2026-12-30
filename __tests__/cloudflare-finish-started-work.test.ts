import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { finishStartedWork } from "@/cloudflare/opennext/finish-started-work";

const request = (method: string) => new Request("https://www.localley.io/api/itineraries/generate", { method });

describe("a started POST runs to its end when the visitor leaves", () => {
  it("keeps a POST alive, also a failed one, and never a page view", async () => {
    const waitUntil = vi.fn();
    const answer = Promise.resolve(new Response("ok"));
    expect(finishStartedWork(request("POST"), answer, waitUntil)).toBe(answer);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const failed = Promise.reject(new Error("down"));
    await expect(finishStartedWork(request("POST"), failed, waitUntil)).rejects.toThrow("down");
    await expect(waitUntil.mock.calls[1][0]).resolves.toBeUndefined();
    finishStartedWork(request("GET"), answer, waitUntil);
    expect(waitUntil).toHaveBeenCalledTimes(2);
  });

  it("the Worker entry uses it for the app", () => {
    expect(readFileSync("cloudflare/opennext/worker.ts", "utf8")).toContain("finishStartedWork(forwarded, handler.fetch(forwarded, env, ctx)");
  });
});
