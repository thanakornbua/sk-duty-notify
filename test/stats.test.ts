import { beforeEach, describe, expect, it } from "vitest";
import { FixedClock } from "../src/clock";
import { FakeLineClient } from "../src/line-fake";
import { admin, amPm, at, call, D, db, dutyId, MIN, publishRows, reset, seedLocation, seedMembers } from "./helpers";

const PREV = "2026-03-01", clock = new FixedClock(at(D, "13:00")), line = new FakeLineClient();
const get = async (path: string) => { const r = await admin(line, clock, "GET", path); return { status: r.status, data: (await r.json()) as any }; };
const set = async (id: number, status: string, late: number | null = null, source: string | null = null, minutes = 0) =>
  db.prepare("UPDATE duties SET status = ?, late = ?, source = ?, checked_in_at = CASE WHEN ?1 = 'CHECKED_IN' THEN start_at + ? END WHERE id = ?")
    .bind(status, late, source, minutes * MIN, id).run();

beforeEach(async () => {
  await reset();
  await seedMembers(4);
  await db.batch([db.prepare("UPDATE members SET grp = 'Math' WHERE id <= 2"), db.prepare("UPDATE members SET grp = 'Thai' WHERE id = 3")]);
  await seedLocation();
  await publishRows(amPm([PREV, D], 3));
  await set(await dutyId(1), "CHECKED_IN", 0, "gps", -5);
  await set(await dutyId(2), "CHECKED_IN", 1, "gps", 45);
  await set(await dutyId(3), "MISSED");
  await set(await dutyId(1, "AM", PREV), "CHECKED_IN", 0, "override");
  await db.prepare("UPDATE duties SET status = 'CANCELLED' WHERE id = ?").bind(await dutyId(3, "PM")).run();
});

describe("management statistics", () => {
  it("needs a signed-in admin and a sensible range", async () => {
    for (const p of [`/admin/api/stats?from=${D}&to=${D}`, `/admin/api/members/1/records?from=${D}&to=${D}`]) expect((await call(line, clock, "GET", p)).status).toBe(401);
    expect((await get("/admin/api/stats")).data.error).toBe("invalid_range");
    expect((await get(`/admin/api/stats?from=${D}&to=${PREV}`)).status).toBe(400);
    expect((await get("/admin/api/stats?from=2026-99-99&to=2026-99-99")).status).toBe(400);
    expect((await get("/admin/api/stats?from=2025-01-01&to=2026-01-01")).status).toBe(200);
    expect((await get("/admin/api/stats?from=2025-01-01&to=2026-01-02")).data).toMatchObject({ error: "range_too_long", max: 366 });
  });

  it("counts each duty once, leaves out cancelled ones, and compares with the period before", async () => {
    const { data } = await get(`/admin/api/stats?from=${D}&to=${D}`);
    expect(data.totals).toEqual({ total: 5, checkedIn: 2, late: 1, missed: 1, pending: 2, override: 0 });
    expect(data.previous).toMatchObject({ from: PREV, to: PREV, total: 6, checkedIn: 1, override: 1, pending: 5 });
    for (const k of ["byDate", "byShift", "byLocation", "byGroup", "members"]) {
      expect(data[k].reduce((n: number, r: any) => n + r.total, 0), k).toBe(5);
    }
    expect(data.byShift.map((s: any) => s.shift)).toEqual(["AM", "PM"]);
    expect(data.groups).toEqual(["Math", "Thai"]);
    expect(data.members.find((m: any) => m.staffCode === "S004")).toMatchObject({ total: 0, checkedIn: 0, missed: 0 });
  });

  it("one group narrows every figure; deactivated members stay only when they had duties", async () => {
    const { data } = await get(`/admin/api/stats?from=${D}&to=${D}&group=Math`);
    expect(data.totals).toMatchObject({ total: 4, checkedIn: 2, missed: 0 });
    expect(data.members.map((m: any) => m.staffCode)).toEqual(["S001", "S002"]);
    await db.prepare("UPDATE members SET active = 0 WHERE id IN (3, 4)").run();
    expect((await get(`/admin/api/stats?from=${D}&to=${D}`)).data.members.map((m: any) => m.staffCode)).toEqual(["S001", "S002", "S003"]);
  });

  it("no duties: zeros, not nulls", async () => {
    const { data } = await get("/admin/api/stats?from=2026-05-01&to=2026-05-31");
    expect(data.totals).toEqual({ total: 0, checkedIn: 0, late: 0, missed: 0, pending: 0, override: 0 });
    expect(data.byDate).toEqual([]);
  });

  it("one member: profile, history and coming duties, without coordinates or the LINE id", async () => {
    const { data } = await get(`/admin/api/members/2/records?from=${PREV}&to=${D}`);
    expect(data.member).toMatchObject({ staffCode: "S002", grp: "Math", linked: 1, consent: 1, active: 1 });
    expect(data.totals).toMatchObject({ total: 4, checkedIn: 1, late: 1 });
    expect(data.lateAfterMinutes).toBe(30);
    expect(data.next.map((d: any) => [d.date, d.shift])).toEqual([[D, "PM"]]);
    expect(JSON.stringify(data)).not.toMatch(/U002|"lat"|"lng"/);
    expect((await get(`/admin/api/members/99/records?from=${D}&to=${D}`)).status).toBe(404);
  });
});
