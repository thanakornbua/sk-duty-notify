import { beforeEach, describe, expect, it } from "vitest";
import { FixedClock } from "../src/clock";
import { FakeLineClient } from "../src/line-fake";
import { findAnomalies } from "../src/report";
import { runScheduler } from "../src/scheduler";
import { admin, at, call, D, db, dutyId, LIFF, MIN, SITE, standardDay, token } from "./helpers";

let line: FakeLineClient, clock: FixedClock;
beforeEach(async () => { await standardDay({ unlinked: [9] }); line = new FakeLineClient(); clock = new FixedClock(at(D, "06:40")); });

async function checkIn(n: number, pos = { lat: SITE.lat, lng: SITE.lng, accuracy: 10 }) {
  const s = (await (await call(line, clock, "POST", "/api/checkin/start", { idToken: token(n) })).json()) as any;
  return call(line, clock, "POST", "/api/checkin/submit", { idToken: token(n), dutyId: s.current.dutyId, nonce: s.current.nonce, clientTs: clock.now(), ...pos });
}
const today = async (date = D) => (await (await admin(line, clock, "GET", `/admin/api/today?date=${date}`)).json()) as any;

describe("admin API", () => {
  it("all admin routes need a signed-in session", async () => {
    for (const p of ["/admin/api/today", "/admin/api/members", "/admin/api/checkins", "/admin/api/export.csv?from=2026-03-02"]) {
      expect((await call(line, clock, "GET", p)).status).toBe(401);
    }
  });

  it("AC5: who has and has not checked in, with reasons, push status kept separate", async () => {
    await runScheduler({ db, clock: new FixedClock(at(D, "06:30")), line, liffId: LIFF, rand: () => 0.5 });
    await checkIn(1);
    await checkIn(2, { lat: SITE.lat + 0.01, lng: SITE.lng, accuracy: 10 });
    const t = await today();
    expect(t.counts).toMatchObject({ total: 20, checkedIn: 1, pending: 19, rejectedAttempts: 1 });
    const d1 = t.duties.find((d: any) => d.staffCode === "S001" && d.shift === "AM");
    expect(d1).toMatchObject({ status: "CHECKED_IN", source: "gps", attempts: 1 });
    expect(d1.push.PROMPT).toMatchObject({ status: "API_ACCEPTED" });
    const d2 = t.duties.find((d: any) => d.staffCode === "S002" && d.shift === "AM");
    expect(d2).toMatchObject({ status: "PENDING", rejected: 1, lastAttempt: { result: "outside_geofence" } });
    expect(JSON.stringify(t)).not.toMatch(/delivered|U00\d/i); // no "delivered", no LINE ids
    expect(t.alerts.map((a: any) => a.code)).toContain("unlinked_on_duty");
  });

  it("unknown roster dates are flagged, never shown as a day off", async () => {
    const t = await today("2026-03-05");
    expect(t).toMatchObject({ rosterKnown: false, counts: { total: 0 } });
    expect((await today()).alerts.map((a: any) => a.code)).toContain("roster_unknown_tomorrow");
  });

  it("override needs a note, is audited, and works on MISSED duties", async () => {
    const id = await dutyId(3);
    expect((await admin(line, clock, "POST", `/admin/api/duties/${id}/override`, { note: "" })).status).toBe(400);
    await db.prepare("UPDATE duties SET status = 'MISSED' WHERE id = ?").bind(id).run();
    expect((await admin(line, clock, "POST", `/admin/api/duties/${id}/override`, { note: "GPS failed indoors, seen by coordinator" })).status).toBe(200);
    expect(await db.prepare("SELECT status, source, override_note, override_by FROM duties WHERE id = ?").bind(id).first())
      .toEqual({ status: "CHECKED_IN", source: "override", override_note: "GPS failed indoors, seen by coordinator", override_by: "ops.admin" });
    expect((await db.prepare("SELECT actor FROM audit_log WHERE event = 'duty_override'").first())!.actor).toBe("admin:ops.admin");
    expect((await admin(line, clock, "POST", `/admin/api/duties/${id}/override`, { note: "again" })).status).toBe(409);
  });

  it("raw coordinates only through the admin attempts endpoint", async () => {
    await checkIn(1);
    const r = (await (await admin(line, clock, "GET", `/admin/api/checkins?date=${D}`)).json()) as any;
    expect(r.attempts[0]).toMatchObject({ staff_code: "S001", lat: SITE.lat, lng: SITE.lng });
    expect(JSON.stringify(await today())).not.toContain(String(SITE.lng));
  });

  it("CSV export escapes text and neutralises formulas", async () => {
    await db.prepare("UPDATE members SET label = '=HYPERLINK(\"x\")' WHERE id = 1").run();
    await checkIn(1);
    const res = await admin(line, clock, "GET", `/admin/api/export.csv?from=${D}&to=${D}`);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    const csv = await res.text();
    const lines = csv.trim().split("\r\n");
    expect(lines.length).toBe(21);
    expect(lines[0]).toMatch(/^date,staff_code,label/);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toMatch(/CHECKED_IN,no,2026-03-02 06:40,gps/);
  });

  it("locations: upsert replaces points and validates ranges", async () => {
    const bad = await admin(line, clock, "POST", "/admin/api/locations", { code: "HALL", name: "Hall", points: [{ lat: 13.7, lng: 100.5, radiusM: 5 }] });
    expect(bad.status).toBe(400);
    const ok = await admin(line, clock, "POST", "/admin/api/locations", { code: "HALL", name: "Hall", allowedAccuracyM: 80,
      points: [{ lat: 13.7, lng: 100.5 }, { lat: 13.701, lng: 100.5, radiusM: 150 }] });
    expect(ok.status).toBe(200);
    const list = (await (await admin(line, clock, "GET", "/admin/api/locations")).json()) as any;
    const hall = list.locations.find((l: any) => l.code === "HALL");
    expect(hall.points.map((p: any) => p.radius_m)).toEqual([100, 150]);
  });

  it("a location can be edited after check-ins; old attempts keep their original point", async () => {
    await checkIn(1);
    const before = await db.prepare("SELECT point_id FROM checkins").first<{ point_id: number }>();
    const res = await admin(line, clock, "POST", "/admin/api/locations", { code: "GATE", name: "Moved", points: [{ lat: SITE.lat + 0.01, lng: SITE.lng, radiusM: 50 }] });
    expect(res.status).toBe(200);
    expect((await db.prepare("SELECT retired_at FROM geofence_points WHERE id = ?").bind(before!.point_id).first())!.retired_at).toBe(clock.now());
    const list = (await (await admin(line, clock, "GET", "/admin/api/locations")).json()) as any;
    expect(list.locations.find((l: any) => l.code === "GATE").points.map((p: any) => p.radius_m)).toEqual([50]);
    // The new geofence applies: the old spot is now outside.
    expect((await (await checkIn(2)).json() as any).result).toBe("outside_geofence");
  });

  it("members upsert with Google emails", async () => {
    const up = (members: unknown[]) => admin(line, clock, "POST", "/admin/api/members", { members });
    expect((await up([{ staffCode: "S100", label: "Person 100", email: "P100@School.test" }, { staffCode: "first.la", label: "Dot code" }])).status).toBe(200);
    expect((await db.prepare("SELECT email FROM members WHERE staff_code = 'S100'").first())!.email).toBe("p100@school.test");
    expect((await up([{ staffCode: "bad code", label: "x" }])).status).toBe(400);
    expect(((await (await up([{ staffCode: "S101", label: "x", email: "x@gmail.com" }])).json()) as any).error).toBe("invalid_member_email");
    expect(((await (await up([{ staffCode: "S101", label: "x", email: "a@school.test" }, { staffCode: "S102", label: "y", email: "A@school.test" }])).json()) as any))
      .toEqual({ error: "duplicate_member_email", index: 2 });
    expect((await up([{ staffCode: "S103", label: "z", email: "p100@school.test" }])).status).toBe(409);
    // Re-upserting without an email keeps the stored one.
    await up([{ staffCode: "S100", label: "Renamed" }]);
    expect((await db.prepare("SELECT email FROM members WHERE staff_code = 'S100'").first())!.email).toBe("p100@school.test");
  });

  it("members: adding never overwrites, editing clears blanks, a file keeps blanks and can be previewed", async () => {
    const save = async (members: unknown[], extra = {}) => {
      const r = await admin(line, clock, "POST", "/admin/api/members", { members, ...extra });
      return { status: r.status, body: (await r.json()) as any };
    };
    const row = (code: string) => db.prepare("SELECT label, grp, email, line_user_id FROM members WHERE staff_code = ?").bind(code).first();
    const old = await row("S001");
    expect(await save([{ staffCode: "S001", label: "Someone else" }], { mode: "create" }))
      .toEqual({ status: 409, body: { error: "staff_code_taken", code: "S001", name: old!.label } });
    expect(await row("S001")).toEqual(old);
    expect((await save([{ staffCode: "S200", label: "New", email: "n@school.test", group: "Math" }], { mode: "create" })).status).toBe(200);

    // File import: blanks keep what is stored; a preview changes nothing.
    const preview = await save([{ staffCode: "S200", label: "Newer" }, { staffCode: "S201", label: "Other" }], { preview: true });
    expect(preview.body).toEqual({ added: 1, updated: 1, inactive: 0, renamed: [{ staffCode: "S200", from: "New", to: "Newer" }] });
    expect((await row("S200"))!.label).toBe("New");
    await save([{ staffCode: "S200", label: "Newer" }]);
    expect(await row("S200")).toMatchObject({ label: "Newer", grp: "Math", email: "n@school.test" });

    expect((await save([{ staffCode: "S200", label: "Newer" }], { mode: "update" })).status).toBe(200);
    expect(await row("S200")).toMatchObject({ grp: null, email: null });
    expect((await save([{ staffCode: "S999", label: "x" }], { mode: "update" })).status).toBe(404);
  });

  it("deactivating cancels upcoming duties and locks the member out; a file does not bring them back", async () => {
    const list = async () => ((await (await admin(line, clock, "GET", "/admin/api/members")).json()) as any).members;
    const one = async () => (await list()).find((m: any) => m.staff_code === "S001");
    const before = await one();
    expect(before).toMatchObject({ active: 1, upcoming: 2 });
    const res = await admin(line, clock, "POST", `/admin/api/members/${before.id}/deactivate`);
    expect(await res.json()).toEqual({ ok: true, cancelled: 2 });
    expect(await one()).toMatchObject({ active: 0, upcoming: 0, linked: 1 });
    expect((await today()).counts.total).toBe(18);
    expect((await call(line, clock, "POST", "/api/checkin/start", { idToken: token(1) })).status).not.toBe(200);
    await runScheduler({ db, clock: new FixedClock(at(D, "06:41")), line, liffId: LIFF, rand: () => 0.5 });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE member_id = ? AND status = 'API_ACCEPTED'").bind(before.id).first<{ n: number }>())!.n).toBe(0);

    const file = { members: [{ staffCode: "S001", label: before.label }] };
    expect(await (await admin(line, clock, "POST", "/admin/api/members", { ...file, preview: true })).json()).toMatchObject({ updated: 1, inactive: 1 });
    await admin(line, clock, "POST", "/admin/api/members", file);
    expect((await one()).active).toBe(0);
    expect((await admin(line, clock, "POST", `/admin/api/members/${before.id}/activate`)).status).toBe(200);
    expect(await one()).toMatchObject({ active: 1, upcoming: 0 });
    expect((await admin(line, clock, "POST", "/admin/api/members/9999/deactivate")).status).toBe(404);
    expect((await admin(line, clock, "POST", "/admin/api/members/9999/activate")).status).toBe(404);
  });

  it("unlinking LINE also unpins messages waiting for a retry", async () => {
    await db.prepare(`INSERT INTO outbox (kind, channel, dedupe_key, member_id, duty_date, duty_id, status, due_at, deadline_at, next_attempt_at, target_user_id, payload, retry_key, created_at, updated_at)
       VALUES ('REMINDER', 'line', 'pinned', 1, ?, NULL, 'RETRY_WAIT', 0, 0, 0, 'old', '[]', 'k', 0, 0)`).bind(D).run();
    expect((await admin(line, clock, "POST", "/admin/api/members/1/unlink")).status).toBe(200);
    expect(await db.prepare("SELECT target_user_id, payload, retry_key FROM outbox WHERE dedupe_key = 'pinned'").first()).toEqual({ target_user_id: null, payload: null, retry_key: null });
    expect((await db.prepare("SELECT line_user_id FROM members WHERE id = 1").first())!.line_user_id).toBeNull();
  });

  it("a new location never replaces one that uses the same code", async () => {
    const body = { code: "GATE", name: "Other place", points: [{ lat: 13.8, lng: 100.6 }], create: true };
    const res = await admin(line, clock, "POST", "/admin/api/locations", body);
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error).toBe("location_code_taken");
    const list = (await (await admin(line, clock, "GET", "/admin/api/locations")).json()) as any;
    const gate = list.locations.find((l: any) => l.code === "GATE");
    expect(gate.name).not.toBe("Other place");
    expect(gate.points[0].lat).toBe(SITE.lat);
    expect(gate.upcoming).toBe(20);
    expect((await admin(line, clock, "POST", "/admin/api/locations", { ...body, code: "NEW" })).status).toBe(200);
  });

  it("the failed alert names people with real failures, not members who never linked LINE", async () => {
    const fail = (member: number, key: string, error: string) => db.prepare(
      `INSERT INTO outbox (kind, channel, dedupe_key, member_id, duty_date, duty_id, status, due_at, deadline_at, next_attempt_at, last_error, created_at, updated_at)
       VALUES ('REMINDER', 'line', ?, ?, ?, NULL, 'FAILED', 0, 0, 0, ?, 0, 0)`).bind(key, member, D, error).run();
    await fail(9, "x9", "deadline_passed");
    expect((await today()).alerts.map((a: any) => a.code)).not.toContain("push_failed");
    await fail(1, "x1", "http_400: bad");
    const alert = (await today()).alerts.find((a: any) => a.code === "push_failed");
    expect(alert.params.count).toBe(1);
    expect(alert.params.names).toContain("(S001)");
  });

  it("anomalies name the members; the CSV has the duty and accepted check-in ids", async () => {
    await checkIn(1); await checkIn(2);
    expect((await today()).anomalies[0]).toMatchObject({ kind: "identical_coords", params: { n: 2 }, members: [{ staffCode: "S001" }, { staffCode: "S002" }] });
    const csv = await (await admin(line, clock, "GET", `/admin/api/export.csv?from=${D}&to=${D}`)).text();
    const [head, first] = csv.split("\r\n").map((l) => l.split(","));
    expect(head.slice(-2)).toEqual(["duty_id", "checkin_id"]);
    const checkin = await db.prepare("SELECT id FROM checkins WHERE duty_id = ? AND result = 'ok'").bind(Number(first.at(-2))).first<{ id: number }>();
    expect(first.at(-1)).toBe(String(checkin!.id));
  });
});

describe("anomaly flags", () => {
  const a = (id: number, member: number, t: number, lat: number, extra: Record<string, unknown> = {}) =>
    ({ id, duty_id: null, member_id: member, submitted_at: t, client_ts: t, lat, lng: 100.5, accuracy_m: 10, distance_m: 0, result: "ok", reason: null, ...extra }) as any;

  it("identical coordinates across members, impossible jumps, repeated low accuracy, zero accuracy, clock skew", () => {
    const t = at(D, "06:40");
    const kinds = findAnomalies([
      a(1, 1, t, 13.75), a(2, 2, t, 13.75),                                  // identical
      a(3, 3, t, 13.75), a(4, 3, t + 60_000, 13.80),                         // 5.5 km in 1 min
      ...[5, 6, 7].map((i) => a(i, 4, t + i, 13.7, { result: "low_accuracy" })),
      a(8, 5, t, 13.6, { accuracy_m: 0 }),
      a(9, 6, t, 13.5, { client_ts: t - 10 * MIN }),
    ]).map((x) => x.kind);
    expect(kinds).toEqual(expect.arrayContaining(["identical_coords", "impossible_jump", "repeated_low_accuracy", "zero_accuracy", "clock_skew"]));
  });

  it("small GPS jitter is not an impossible jump", () => {
    const t = at(D, "06:40");
    expect(findAnomalies([a(1, 1, t, 13.75), a(2, 1, t + 5000, 13.7501)])).toEqual([]);
  });
});

describe("retention", () => {
  it("raw lat/lng are purged after the retention period; result and distance remain", async () => {
    await checkIn(1);
    await runScheduler({ db, clock: new FixedClock(clock.now() + 91 * 1440 * MIN) });
    const row = await db.prepare("SELECT lat, lng, result, distance_m FROM checkins").first<Record<string, unknown>>();
    expect(row).toMatchObject({ lat: null, lng: null, result: "ok" });
    expect(row!.distance_m).not.toBeNull();
  });
});
