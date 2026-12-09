import { describe, expect, it } from "vitest";
import { saveDraft, takeDraft } from "@/lib/ugc/draft";

function mem(): Storage {
    const m = new Map<string, string>();
    return {
        get length() { return m.size; },
        clear: () => m.clear(),
        getItem: (k) => m.get(k) ?? null,
        key: (i) => [...m.keys()][i] ?? null,
        removeItem: (k) => { m.delete(k); },
        setItem: (k, v) => { m.set(k, String(v)); },
    };
}

describe("ugc draft (Push QE1)", () => {
    it("round-trips text and rating once, per kind and spot", () => {
        const s = mem();
        saveDraft("review", "a", { text: "Great noodles", rating: 4 }, 1000, s);
        saveDraft("room", "a", { text: "Queue now?" }, 1000, s);
        expect(takeDraft("room", "b", 2000, s)).toBeNull();
        expect(takeDraft("review", "a", 2000, s)).toEqual({ text: "Great noodles", rating: 4 });
        expect(takeDraft("review", "a", 2000, s)).toBeNull();
        expect(takeDraft("room", "a", 2000, s)).toEqual({ text: "Queue now?" });
    });

    it("drops empty, expired, future and broken drafts", () => {
        const s = mem();
        saveDraft("room", "a", { text: "   " }, 0, s);
        expect(s.length).toBe(0);
        saveDraft("room", "a", { text: "old" }, 0, s);
        expect(takeDraft("room", "a", 24 * 3600 * 1000 + 1, s)).toBeNull();
        saveDraft("room", "a", { text: "future" }, 5000, s);
        expect(takeDraft("room", "a", 1000, s)).toBeNull();
        s.setItem("ll-draft:room:a", "{not json");
        expect(takeDraft("room", "a", 0, s)).toBeNull();
        saveDraft("review", "a", { text: "x", rating: 9 }, 0, s);
        expect(takeDraft("review", "a", 0, s)).toEqual({ text: "x" });
    });

    it("caps stored text and survives a throwing storage", () => {
        const s = mem();
        saveDraft("room", "a", { text: "y".repeat(5000) }, 0, s);
        expect(takeDraft("room", "a", 0, s)?.text.length).toBe(2000);
        const bad = { ...mem(), getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } } as Storage;
        expect(() => saveDraft("room", "a", { text: "z" }, 0, bad)).not.toThrow();
        expect(takeDraft("room", "a", 0, bad)).toBeNull();
    });
});
