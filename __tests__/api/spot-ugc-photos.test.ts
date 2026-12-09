// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

const photoMocks = vi.hoisted(() => ({ stored: [] as string[], deleted: [] as string[], failOn: -1 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ugc/photos", () => ({
    storeUgcPhoto: async (file: File, scope: string, owner: string) => {
        if (file.name === "bad.jpg") return { ok: false, error: "Use a JPEG, PNG, WebP or HEIC photo." };
        const key = `${scope}/${owner}/${file.name}.webp`;
        photoMocks.stored.push(key);
        return { ok: true, photo: { key, w: 800, h: 600 } };
    },
    deleteUgcPhotos: async (keys: string[]) => { photoMocks.deleted.push(...keys); },
}));

import { PHOTOS_PER_DAY, ROOM_PHOTOS_MAX, listRoom, postRoomMessage, type RoomDb } from "@/lib/spots/room";
import { REVIEW_PHOTOS_MAX, replaceReviewPhotos, reviewPhotos, type ReviewPhotoDb } from "@/lib/spots/review-photos";
import { readPhotoForm, storePhotoSet } from "@/lib/ugc/upload";

const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const SPOT = "11111111-1111-4111-8111-111111111111";
const REVIEW = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-09T10:00:00.000Z");

let d1: D1Sqlite;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const stored = (n: number, scope: string) => Array.from({ length: n }, (_, i) => ({ key: `${scope}/o/p${++seq}-${i}.webp`, w: 800, h: 600 }));
const store = (n: number, scope = "rooms") => async () => ({ ok: true as const, photos: stored(n, scope) });

beforeEach(() => {
    d1 = new D1Sqlite();
    d1.sqlite.exec("CREATE TABLE spots (id TEXT PRIMARY KEY);");
    d1.sqlite.exec(SPOT_REVIEWS);
    d1.sqlite.exec(M0052);
    d1.sqlite.exec(`INSERT INTO spots VALUES ('${SPOT}')`);
    d1.sqlite.exec(`INSERT INTO spot_reviews (id, spot_id, clerk_user_id, rating, comment, updated_at, ai_reviewed_at, ai_verdict)
        VALUES ('${REVIEW}', '${SPOT}', 'u1', 5, 'Great noodles', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 'allow')`);
    photoMocks.stored = []; photoMocks.deleted = [];
});

describe("room photos", () => {
    const db = () => d1 as unknown as RoomDb;

    it("posts photos without text and lists them with small and large URLs", async () => {
        const result = await postRoomMessage(db(), { spotId: SPOT, userId: "u1", author: "Ann", body: "", now: NOW, id: uuid(), photoCount: 2, storePhotos: store(2) });
        expect(result.status).toBe("ok");
        const list = await listRoom(db(), SPOT);
        if (list.status !== "ok") throw new Error("unavailable");
        expect(list.messages).toHaveLength(1);
        expect(list.messages[0].body).toBe("");
        expect(list.messages[0].photos).toHaveLength(2);
        expect(list.messages[0].photos[0].src).toMatch(/^\/api\/ugc\/media\/rooms\/o\/.+\.webp$/);
        expect(list.messages[0].photos[0].small).toMatch(/\.s\.webp$/);
        d1.sqlite.exec("UPDATE spot_message_images SET hidden = 1");
        const after = await listRoom(db(), SPOT);
        expect(after.status === "ok" && after.messages).toEqual([]);
    });

    it("refuses too many photos, empty posts and more than PHOTOS_PER_DAY per account", async () => {
        const storePhotos = vi.fn(store(1));
        expect((await postRoomMessage(db(), { spotId: SPOT, userId: "u1", author: "Ann", body: "x", now: NOW, id: uuid(), photoCount: ROOM_PHOTOS_MAX + 1, storePhotos })).status).toBe("invalid");
        expect((await postRoomMessage(db(), { spotId: SPOT, userId: "u1", author: "Ann", body: "  ", now: NOW, id: uuid() })).status).toBe("invalid");
        for (let i = 0; i < PHOTOS_PER_DAY / ROOM_PHOTOS_MAX - 1; i++) {
            // 4 photos per post, spread over the day so the 10-minute post limit does not apply.
            const r = await postRoomMessage(db(), { spotId: SPOT, userId: "u1", author: "Ann", body: "x", now: new Date(NOW.getTime() + i * 15 * 60_000), id: uuid(), photoCount: ROOM_PHOTOS_MAX, storePhotos: store(ROOM_PHOTOS_MAX) });
            expect(r.status).toBe("ok");
        }
        const later = new Date(NOW.getTime() + 20 * 3_600_000);
        storePhotos.mockClear();
        const over = await postRoomMessage(db(), { spotId: SPOT, userId: "u1", author: "Ann", body: "x", now: later, id: uuid(), photoCount: ROOM_PHOTOS_MAX, storePhotos });
        expect(over).toEqual({ status: "invalid", error: `You can share ${PHOTOS_PER_DAY} photos per day.` });
        expect(storePhotos).not.toHaveBeenCalled();
    });

    it("removes the message and the stored photos when the image insert fails", async () => {
        const dropPhotos = vi.fn(async () => undefined);
        const id = uuid();
        const dup = async () => ({ ok: true as const, photos: [{ key: "rooms/o/a.webp", w: 1, h: 1 }, { key: "not-a-room-key", w: 1, h: 1 }] });
        await expect(postRoomMessage(d1 as unknown as RoomDb, { spotId: SPOT, userId: "u1", author: "Ann", body: "x", now: NOW, id, photoCount: 2, storePhotos: dup, dropPhotos })).rejects.toThrow();
        expect(dropPhotos).toHaveBeenCalledWith(["rooms/o/a.webp", "not-a-room-key"]);
        expect(d1.sqlite.prepare("SELECT count(*) AS n FROM spot_messages").get()).toEqual({ n: 0 });
    });
});

describe("review photos", () => {
    const db = () => d1 as unknown as ReviewPhotoDb;
    const input = (over: Partial<Parameters<typeof replaceReviewPhotos>[1]> = {}) => ({
        spotId: SPOT, reviewId: REVIEW, userId: "u1", now: NOW, photoCount: 2, storePhotos: store(2, "reviews"), dropPhotos: async () => undefined, ...over,
    });

    it("replaces the set, resets the AI review and returns the old keys", async () => {
        const first = await replaceReviewPhotos(db(), input());
        expect(first.status).toBe("ok");
        const row = d1.sqlite.prepare("SELECT updated_at, ai_reviewed_at, ai_verdict FROM spot_reviews").get();
        expect(row).toEqual({ updated_at: NOW.toISOString(), ai_reviewed_at: null, ai_verdict: null });
        expect((await replaceReviewPhotos(db(), input({ now: new Date(NOW.getTime() + 30_000) }))).status).toBe("limited");
        const second = await replaceReviewPhotos(db(), input({ now: new Date(NOW.getTime() + 61_000), photoCount: 1, storePhotos: store(1, "reviews") }));
        expect(second.status === "ok" && second.removed).toHaveLength(2);
        const map = await reviewPhotos(db(), [REVIEW, "not-an-id"]);
        expect(map.get(REVIEW)).toHaveLength(1);
        d1.sqlite.exec("UPDATE spot_review_images SET hidden = 1");
        expect((await reviewPhotos(db(), [REVIEW])).size).toBe(0);
    });

    it("refuses other users, unknown reviews and more than REVIEW_PHOTOS_MAX", async () => {
        expect((await replaceReviewPhotos(db(), input({ userId: "u2" }))).status).toBe("forbidden");
        expect((await replaceReviewPhotos(db(), input({ reviewId: "33333333-3333-4333-8333-333333333333" }))).status).toBe("missing");
        expect((await replaceReviewPhotos(db(), input({ photoCount: REVIEW_PHOTOS_MAX + 1 }))).status).toBe("invalid");
    });
});

describe("upload helpers", () => {
    const multipart = (files: File[], body = "hi") => {
        const form = new FormData();
        form.set("body", body);
        for (const file of files) form.append("photos", file);
        return new Request("https://www.localley.io/x", { method: "POST", body: form });
    };
    const file = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "image/jpeg" });

    it("reads JSON and multipart, skips empty files and enforces the max", async () => {
        const json = new Request("https://www.localley.io/x", { method: "POST", body: JSON.stringify({ body: "yo" }), headers: { "content-type": "application/json" } });
        expect(await readPhotoForm(json, 4)).toEqual({ body: "yo", photos: [] });
        const parsed = await readPhotoForm(multipart([file("a.jpg"), file("empty.jpg", 0)]), 4);
        expect("photos" in parsed && parsed.photos.map((f) => f.name)).toEqual(["a.jpg"]);
        expect(await readPhotoForm(multipart([file("a"), file("b"), file("c")]), 2)).toEqual({ error: "Add up to 2 photos." });
    });

    it("removes stored photos again when one of the set fails", async () => {
        const result = await storePhotoSet([file("a.jpg"), file("bad.jpg")], "rooms", "m1");
        expect(result.ok).toBe(false);
        expect(photoMocks.deleted).toEqual(["rooms/m1/a.jpg.webp"]);
        const ok = await storePhotoSet([file("a.jpg"), file("b.jpg")], "reviews", "r1");
        expect(ok.ok && ok.photos.map((p) => p.key)).toEqual(["reviews/r1/a.jpg.webp", "reviews/r1/b.jpg.webp"]);
    });
});
