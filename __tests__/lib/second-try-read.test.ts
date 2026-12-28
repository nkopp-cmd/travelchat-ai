// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { secondTryRead } from "@/lib/app-data/second-try-read";

const never = () => new Promise<string>(() => {});
const fault = () => Promise.reject(new Error("D1_ERROR: internal error; reference = abc"));

describe("secondTryRead", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("reads once when the first read answers", async () => {
    const read = vi.fn(async () => "ok");
    await expect(secondTryRead(read)).resolves.toBe("ok");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("answers from the second read when the first one is silent", async () => {
    const read = vi.fn<() => Promise<string>>().mockImplementationOnce(never).mockResolvedValue("ok");
    const result = secondTryRead(read);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("ok");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps a slow first answer when the later reads fail", async () => {
    const slow = () => new Promise<string>((resolve) => { setTimeout(() => resolve("slow"), 8_000); });
    const read = vi.fn<() => Promise<string>>().mockImplementationOnce(slow).mockImplementation(fault);
    const result = secondTryRead(read);
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(result).resolves.toBe("slow");
  });

  it("stops after 3 reads and gives the error", async () => {
    const read = vi.fn(fault);
    const result = expect(secondTryRead(read)).rejects.toThrow("internal error");
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("starts at most 3 reads when all are silent", async () => {
    const read = vi.fn(never);
    void secondTryRead(read);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("does not repeat a wrong query", async () => {
    const read = vi.fn(() => Promise.reject(new Error("D1_ERROR: no such column: x: SQLITE_ERROR")));
    await expect(secondTryRead(read)).rejects.toThrow("no such column");
    expect(read).toHaveBeenCalledTimes(1);
  });
});
