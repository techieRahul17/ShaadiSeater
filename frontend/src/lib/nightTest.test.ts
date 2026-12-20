import { describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { SURPRISES, audit, rescue, sinceThen } from "./nightTest";
import { tableViews } from "./plan";
import { placeAt, walkers } from "./walk";

const hall: SolveRequest = {
  eventId: "e",
  tables: [
    { id: "A", name: "Table 1", capacity: 6, accessible: true, zone: "door", x: 0, y: 0 },
    { id: "B", name: "Table 2", capacity: 6, x: 3, y: 0 },
    { id: "C", name: "Table 3", capacity: 6, warmth: 9, x: 0, y: 3 },
  ],
  parties: [
    { id: "P", name: "Mehta family", keepTogether: true },
    { id: "Q", name: "Iyer family" },
  ],
  guests: [
    { id: "p1", name: "Asha", partyId: "P", rsvp: "yes" },
    { id: "p2", name: "Dev", partyId: "P", rsvp: "yes" },
    { id: "p3", name: "Dadi", partyId: "P", rsvp: "yes", elderly: true },
    { id: "q1", name: "Ravi", partyId: "Q", rsvp: "yes" },
    { id: "q2", name: "Uma", partyId: "Q", rsvp: "no" },
  ],
};
const seats = { p1: "B", p2: "B", p3: "B", q1: "B" };
const [late, table, argument, ankle, fog] = SURPRISES.map((make) => make(hall, seats)!);

describe("the wedding night test", () => {
  it("makes five surprises out of the plan people have", () => {
    expect(late.request.guests).toHaveLength(10);
    expect(late.request.parties!.at(-1)).toMatchObject({ keepTogether: true });
    expect(table).toMatchObject({ title: "Table 2 breaks", broken: { id: "B" } });
    expect(table.request.tables.map((t) => t.id)).toEqual(["A", "C"]);
    expect(argument.detail).toBe("Asha and Ravi were at the same table. Not any more.");
    expect(argument.request.guests[0].keepApart).toEqual(["q1"]);
    expect(ankle.detail).toMatch(/^Ravi needs a wheelchair/);
    expect(fog.detail).toBe("3 guests from the Mehta family can't make it.");
    expect(fog.request.guests.filter((g) => g.rsvp === "no")).toHaveLength(4);
  });

  it("skips what doesn't fit the wedding", () => {
    const full = { ...hall, tables: [{ id: "B", capacity: 4 }], parties: [] };
    expect(SURPRISES.map((make) => make(full, seats)).filter(Boolean).map((s) => s!.title)).toEqual(["Two guests fall out"]);
  });

  it("never asks the server to save", () => {
    expect(rescue(table, seats)).toMatchObject({ mode: "incremental", dryRun: true, baseVersion: 0, previousAssignments: seats });
  });

  it("counts guests from a broken table as moved, not new", () => {
    const plan = { assignments: { p1: "C", q1: "B", new: "C" }, newlySeated: ["p1", "new"], moved: [] } as unknown as Plan;
    expect(sinceThen(plan, seats)).toMatchObject({ moved: [{ guestId: "p1", from: "B", to: "C" }], newlySeated: ["new"] });
  });

  it("finds every broken rule by itself", () => {
    expect(audit(hall, seats)).toEqual({ standing: 0, broken: 0 });
    expect(audit(table.request, seats)).toEqual({ standing: 4, broken: 0 });
    expect(audit(argument.request, seats).broken).toBe(1);
    expect(audit(ankle.request, seats).broken).toBe(1);
    expect(audit(hall, { ...seats, p1: "C" }).broken).toBe(1);
    expect(audit({ ...hall, tables: [{ id: "B", capacity: 3 }] }, seats).broken).toBe(1);
  });
});

it("walks every guest from the door to their own chair, elders' families first", () => {
  const views = tableViews(hall, { assignments: { ...seats, q1: "A" } } as unknown as Plan);
  const at = new Map([["A", { x: 64, y: 90 }], ["B", { x: 188, y: 90 }], ["C", { x: 64, y: 214 }]]);
  const crowd = walkers(views, at, 64, false);
  expect(crowd.map((w) => w.id)).toEqual(["p1", "p2", "p3", "q1"]);
  for (const w of crowd) {
    expect(placeAt(w, 0).y).toBe(0);
    const end = placeAt(w, w.length + 1);
    const t = at.get(w.id === "q1" ? "A" : "B")!;
    expect(Math.hypot(end.x - t.x, end.y - t.y)).toBeCloseTo(46);
  }
});
