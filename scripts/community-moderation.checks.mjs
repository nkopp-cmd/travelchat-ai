import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { buildPrompt, codexArgs, collect, parseVerdicts, updateStatements, SCHEMA, SOURCES } from "./community-moderation.mjs";

const items = [
  { kind: "question", id: "q1", text: "Is the market open on Sunday?" },
  { kind: "answer", id: "a1", text: "WhatsApp me +66 81 234 5678 for a cheap tour" },
  { kind: "tip", id: "t1", text: "Cash only", photoIndexes: [0] },
  { kind: "message", id: "m1", text: "Queue is short now", photoIndexes: [1, 2] },
];

test("prompt lists every item once and numbers attached photos", () => {
  const prompt = buildPrompt(items);
  for (const item of items) assert.ok(prompt.includes(`"id":"${item.id}"`));
  assert.ok(prompt.includes("attached image #1"));
  assert.equal(SCHEMA.properties.verdicts.items.properties.verdict.enum.join(","), "allow,hide");
});

test("only well-formed verdicts for ids in the batch count; the rest is retried", () => {
  const raw = JSON.stringify({ verdicts: [
    { id: "q1", verdict: "allow", reason: "ordinary question" },
    { id: "a1", verdict: "hide", reason: "contact details   and tout offer" },
    { id: "a1", verdict: "allow", reason: "duplicate ignored" },
    { id: "zz", verdict: "hide", reason: "unknown id" },
    { id: "t1", verdict: "maybe", reason: "bad value" },
  ] });
  const verdicts = parseVerdicts(`noise ${raw} noise`, items);
  assert.deepEqual([...verdicts.keys()], ["q1", "a1"]);
  assert.equal(verdicts.get("a1").reason, "contact details and tout offer");
  assert.equal(parseVerdicts("not json", items).size, 0);
});

test("statements update only unreviewed rows, hide on 'hide', and recount answers", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations/app-preview").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(`migrations/app-preview/${f}`, "utf8"));
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(`INSERT INTO community_questions (id, user_id, author_name, city, topic, title, answer_count) VALUES ('q1', 'u1', 'A', 'seoul', 'food', 'Is the market open on Sunday?', 1);
    INSERT INTO community_answers (id, question_id, user_id, author_name, body) VALUES ('a1', 'q1', 'u2', 'B', 'WhatsApp me for a tour');`);
  const verdicts = new Map([["q1", { verdict: "allow", reason: "ok" }], ["a1", { verdict: "hide", reason: "contact details" }]]);
  for (const s of updateStatements(items, verdicts, "2026-10-25T00:00:00.000Z")) db.prepare(s.sql).run(...s.params);
  assert.deepEqual({ ...db.prepare("SELECT status, ai_verdict, answer_count FROM community_questions WHERE id = 'q1'").get() }, { status: "visible", ai_verdict: "allow", answer_count: 0 });
  assert.deepEqual({ ...db.prepare("SELECT status, ai_verdict, ai_reason FROM community_answers WHERE id = 'a1'").get() }, { status: "hidden", ai_verdict: "hide", ai_reason: "contact details" });
  // A second run never overwrites an earlier review (or an admin decision after it).
  db.exec("UPDATE community_answers SET status = 'visible' WHERE id = 'a1'");
  for (const s of updateStatements(items, new Map([["a1", { verdict: "hide", reason: "again" }]]))) db.prepare(s.sql).run(...s.params);
  assert.equal(db.prepare("SELECT status FROM community_answers WHERE id = 'a1'").get().status, "visible");
});

test("prompt numbers several photos of one room message", () => {
  assert.ok(buildPrompt(items).includes("attached images #2, #3"));
});

test("collect keeps source order, the item limit and the photo budget", () => {
  const [q, , , , message] = SOURCES;
  const rows = [[q, [{ id: "q1", text: "a" }, { id: "q2", text: "b" }]], [message, [{ id: "m1", text: "c", photo_key: "rooms/x/1.s.webp,rooms/x/2.s.webp" }, { id: "m2", text: "d", photo_key: "rooms/y/1.s.webp" }]]];
  assert.deepEqual(collect(rows, 50).map((i) => i.id), ["q1", "q2", "m1", "m2"]);
  assert.deepEqual(collect(rows, 3).map((i) => i.id), ["q1", "q2", "m1"]);
  assert.deepEqual(collect(rows, 50, 2).map((i) => i.id), ["q1", "q2", "m1"]);
  assert.deepEqual(collect(rows, 50, 2)[2].photoKeys, ["rooms/x/1.s.webp", "rooms/x/2.s.webp"]);
});

test("spot rooms and reviews: 'hide' sets hidden = 1, photo keys point at the small copy", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations/app-preview").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(`migrations/app-preview/${f}`, "utf8"));
  db.exec("PRAGMA foreign_keys = OFF");
  const m = "11111111-1111-4111-8111-111111111111", r = "22222222-2222-4222-8222-222222222222";
  db.exec(`INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES ('${m}', 's1', 'u1', 'A', 'DM me for cheap tickets');
    INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES ('${m}', 0, 'rooms/${m}/a.webp', 10, 10), ('${m}', 1, 'rooms/${m}/b.webp', 10, 10);
    INSERT INTO spot_reviews (id, spot_id, clerk_user_id, rating, comment) VALUES ('${r}', 's1', 'u2', 5, 'Great noodles, friendly staff here');`);
  for (const source of SOURCES.filter((s) => s.kind === "message" || s.kind === "review")) {
    const row = db.prepare(`SELECT src.id AS id, ${source.text} AS text, ${source.photo} AS photo_key FROM ${source.table} src WHERE src.ai_reviewed_at IS NULL`).get();
    if (source.kind === "message") assert.equal(row.photo_key, `rooms/${m}/a.s.webp,rooms/${m}/b.s.webp`);
    else assert.equal(row.photo_key, null);
  }
  const batch = [{ kind: "message", id: m }, { kind: "review", id: r }];
  const verdicts = new Map([[m, { verdict: "hide", reason: "contact request" }], [r, { verdict: "allow", reason: "ok" }]]);
  for (const s of updateStatements(batch, verdicts, "2026-12-09T00:00:00.000Z")) db.prepare(s.sql).run(...s.params);
  assert.deepEqual({ ...db.prepare(`SELECT hidden, ai_verdict FROM spot_messages WHERE id = '${m}'`).get() }, { hidden: 1, ai_verdict: "hide" });
  assert.deepEqual({ ...db.prepare(`SELECT hidden, ai_verdict FROM spot_reviews WHERE id = '${r}'`).get() }, { hidden: 0, ai_verdict: "allow" });
});

test("codex argv ends option parsing before the prompt, so -i cannot swallow it", () => {
  const args = codexArgs("s.json", "o.json", ["a.jpg", "b.jpg"], "PROMPT");
  assert.deepEqual(args.slice(-2), ["--", "PROMPT"]);
  assert.deepEqual(args.filter((a) => a === "-i").length, 2);
  assert.deepEqual(codexArgs("s.json", "o.json", [], "P").slice(-2), ["--", "P"]);
});
