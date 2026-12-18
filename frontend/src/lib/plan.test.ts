import { describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { signatureChecks, tableViews, warmthColor, withLateGuests } from "./plan";

const request: SolveRequest = {
  eventId: "e",
  tables: [
    { id: "WARM", name: "Table 1", capacity: 4, warmth: 9, accessible: true, zone: "fireplace", x: 0, y: 0 },
    { id: "DOOR", name: "Table 2", capacity: 4, warmth: 8, zone: "door", x: 3, y: 0 },
  ],
  parties: [{ id: "P", name: "Rao family" }],
  guests: [
    { id: "GRAN", name: "Gran", elderly: true, rsvp: "yes" },
    { id: "WC", name: "Wheels", wheelchair: true, rsvp: "yes" },
    { id: "U1", name: "Uncle 1", keepApart: ["U2"], rsvp: "yes" },
    { id: "U2", name: "Uncle 2", rsvp: "yes" },
    { id: "PLUS", name: "", partyId: "P", rsvp: "pending" },
    { id: "NO", name: "Declined", elderly: true, rsvp: "no" },
  ],
};

const plan: Plan = {
  eventId: "e",
  mode: "incremental",
  version: 2,
  assignments: { GRAN: "WARM", WC: "DOOR", U1: "WARM", U2: "DOOR", PLUS: "WARM" },
  tables: [],
  moved: [{ guestId: "U2", from: "WARM", to: "DOOR" }],
  newlySeated: ["PLUS"],
  removed: [],
  stats: { cost: 0, breakdown: { warmth: 0, split: 0, balance: 0, churn: 60 }, seated: 5, seats: 8, churn: 1 },
};

describe("warmthColor", () => {
  it("goes from blue at the door to amber at the fire and clamps", () => {
    expect(warmthColor(0)).toBe(warmthColor(-5));
    expect(warmthColor(10)).toBe(warmthColor(42));
    expect(warmthColor(0)).toContain("hsl(210");
    expect(warmthColor(10)).toContain("hsl(35");
  });
});

describe("tableViews", () => {
  it("joins names, flags and movement onto tables", () => {
    const views = tableViews(request, plan);
    const warm = views.find((v) => v.id === "WARM")!;
    expect(warm.guests.map((g) => g.id)).toEqual(["GRAN", "PLUS", "U1"]);
    const plus = warm.guests.find((g) => g.id === "PLUS")!;
    expect(plus.name).toBe("Guest of Rao family");
    expect(plus.tentative && plus.isNew).toBe(true);
    const u2 = views.find((v) => v.id === "DOOR")!.guests.find((g) => g.id === "U2")!;
    expect(u2.moved).toBe(true);
    expect(u2.movedFrom).toBe("WARM");
  });

  it("renders empty tables before any plan exists", () => {
    const views = tableViews(request, null);
    expect(views).toHaveLength(2);
    expect(views.every((v) => v.guests.length === 0)).toBe(true);
  });
});

describe("signatureChecks", () => {
  it("counts the three signature constraints, ignoring decliners", () => {
    const [warm, wheel, apart] = signatureChecks(request, plan);
    expect(warm).toMatchObject({ ok: 1, total: 1 });
    expect(wheel).toMatchObject({ ok: 0, total: 1 }); // DOOR isn't accessible
    expect(apart).toMatchObject({ ok: 1, total: 1 });
  });

  it("a door-zone table never counts as warm", () => {
    const cold = { ...plan, assignments: { ...plan.assignments, GRAN: "DOOR" } };
    expect(signatureChecks(request, cold)[0]).toMatchObject({ ok: 0, total: 1 });
  });
});

describe("withLateGuests", () => {
  it("builds an incremental request on top of the current plan", () => {
    const next = withLateGuests(request, plan, { parties: [{ id: "L" }], guests: [{ id: "LATE", partyId: "L" }] });
    expect(next.mode).toBe("incremental");
    expect(next.baseVersion).toBe(2);
    expect(next.previousAssignments).toBe(plan.assignments);
    expect(next.guests.at(-1)?.id).toBe("LATE");
    expect(next.parties?.map((p) => p.id)).toEqual(["P", "L"]);
  });
});
