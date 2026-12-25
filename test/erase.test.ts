import { beforeEach, describe, expect, it } from "vitest";
import { FixedClock } from "../src/clock";
import { FakeLineClient } from "../src/line-fake";
import { runScheduler } from "../src/scheduler";
import { admin, amPm, at, call, D, db, dutyId, LIFF, publishRows, reset, seedLocation, seedMembers, TABLES } from "./helpers";

const clock = new FixedClock(at(D, "06:41")), line = new FakeLineClient();
const erase = (id: number, body?: unknown) => admin(line, clock, "POST", `/admin/api/members/${id}/erase`, body);
const count = async (sql: string, ...a: unknown[]) => (await db.prepare(sql).bind(...a).first<{ n: number }>())!.n;
const OWNED = ["link_codes", "duties", "nonces", "checkins", "outbox", "member_sessions", "link_confirmations"];

beforeEach(async () => {
  await reset();
  await seedMembers(3);
  await db.prepare("UPDATE members SET email = 'one@example.ac.th' WHERE id = 1").run();
  await seedLocation();
  await publishRows(amPm([D], 3));
  await runScheduler({ db, clock, line, liffId: LIFF, rand: () => 0.5 });
  for (const m of [1, 2]) {
    const duty = await dutyId(m);
    await db.batch([
      db.prepare("INSERT INTO nonces (id, duty_id, member_id, value, created_at, expires_at) VALUES (?1, ?2, ?1, 'n' || ?1, 1, 2)").bind(m, duty),
      db.prepare("INSERT INTO checkins (duty_id, member_id, submitted_at, lat, lng, result, nonce_id) VALUES (?1, ?2, 1, 13.7, 100.5, 'ok', ?2)").bind(duty, m),
      db.prepare("INSERT INTO link_codes (member_id, code_hash, created_at, expires_at) VALUES (?1, 'h' || ?1, 1, 2)").bind(m),
      db.prepare("INSERT INTO link_confirmations (token_hash, member_id, line_user_id, created_at, expires_at) VALUES ('t' || ?1, ?1, 'U00' || ?1, 1, 2)").bind(m),
      db.prepare("INSERT INTO member_sessions (token_hash, member_id, created_at, expires_at, last_seen_at) VALUES ('s' || ?1, ?1, 1, 2, 1)").bind(m),
    ]);
    await admin(line, clock, "POST", `/admin/api/duties/${duty}/override`, { note: `note about ${m}`, late: false });
    await admin(line, clock, "POST", `/admin/api/members/${m}/unlink`);
  }
});

describe("erasing a member", () => {
  it("needs an admin and the person's own staff code; otherwise nothing changes", async () => {
    expect((await call(line, clock, "POST", "/admin/api/members/1/erase", { staffCode: "S001" })).status).toBe(403);
    for (const body of [undefined, {}, { staffCode: "S002" }, { staffCode: ["S001"] }]) expect((await erase(1, body)).status).toBe(422);
    expect((await erase(99, { staffCode: "S001" })).status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM members")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM duties WHERE member_id = 1")).toBe(2);
  });

  it("removes every trace of that person and nothing of anyone else", async () => {
    const others = async () => Promise.all(OWNED.map((t) => count(`SELECT COUNT(*) AS n FROM ${t} WHERE member_id <> 1`)));
    const before = await others();
    for (const t of OWNED) expect(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE member_id = 1`), t).toBeGreaterThan(0);
    // A roster upload logs warnings that start with the staff code.
    await db.prepare("INSERT INTO audit_log (at, actor, event, detail) VALUES (1, 'admin:x', 'roster_published', ?)").bind(JSON.stringify({ warnings: [{ value: "S001 AM" }] })).run();
    const auditRows = await count("SELECT COUNT(*) AS n FROM audit_log");

    expect(await (await erase(1, { staffCode: "S001" })).json()).toEqual({ ok: true, duties: 2 });

    for (const t of OWNED) expect(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE member_id = 1`), t).toBe(0);
    expect(await others()).toEqual(before);
    const dump = JSON.stringify(await Promise.all(TABLES.map(async (t) => (await db.prepare(`SELECT * FROM ${t}`).all()).results)));
    expect(dump).not.toMatch(/S001|U001|one@example|note about 1/);
    expect(dump).toMatch(/note about 2/);
    // The log keeps that things happened, and says who erased the data.
    expect(await count("SELECT COUNT(*) AS n FROM audit_log")).toBe(auditRows + 1);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'member_erased' AND actor LIKE 'admin:%'")).toBe(1);
    expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  });

  it("drops an unpublished roster that names them; the scheduler and the staff code work afterwards", async () => {
    const rows = amPm(["2026-03-03"], 2);
    const { batchId } = (await (await admin(line, clock, "POST", "/admin/api/imports", { rows })).json()) as any;
    await erase(1, { staffCode: "S001" });
    expect((await admin(line, clock, "POST", `/admin/api/imports/${batchId}/publish`)).status).toBe(409);
    await runScheduler({ db, clock: new FixedClock(at(D, "13:00")), line, liffId: LIFF, rand: () => 0.5 });
    expect((await admin(line, clock, "POST", "/admin/api/members", { mode: "create", members: [{ staffCode: "S001", label: "New person" }] })).status).toBe(200);
    const list = ((await (await admin(line, clock, "GET", "/admin/api/members")).json()) as any).members;
    expect(list.find((m: any) => m.staff_code === "S001")).toMatchObject({ label: "New person", duties: 0, linked: 0, email: null });
  });
});
