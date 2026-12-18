import { describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { moveGroups, readableMessage, signatureChecks, tableViews, warmthColor, withLateGuests } from "./plan";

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
  it("goes from night blue at the door to marigold at the fire and clamps", () => {
    expect(warmthColor(0)).toBe(warmthColor(-5));
    expect(warmthColor(10)).toBe(warmthColor(42));
    expect(warmthColor(0)).toBe("rgb(27, 38, 89)");
    expect(warmthColor(10)).toBe("rgb(248, 182, 64)");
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

describe("keep-apart markers", () => {
  it("marks both guests when only one lists the rule", () => {
    const pair: SolveRequest = {
      eventId: "e",
      tables: [{ id: "T", capacity: 3 }],
      guests: [{ id: "A", keepApart: ["B"] }, { id: "B" }, { id: "C" }],
    };
    const [view] = tableViews(pair, { ...plan, assignments: { A: "T", B: "T", C: "T" } });
    expect(view.guests.map((g) => g.keepApart)).toEqual([true, true, false]);
  });
});

describe("moveGroups", () => {
  it("groups guests by journey with the biggest group first", () => {
    const moved = [
      { guestId: "U1", from: "A", to: "B" },
      { guestId: "GRAN", from: "B", to: "A" },
      { guestId: "PLUS", from: "B", to: "A" },
    ];
    const groups = moveGroups(request, { ...plan, moved });
    expect(groups.map((g) => [g.from, g.to, g.names.length])).toEqual([
      ["B", "A", 2],
      ["A", "B", 1],
    ]);
    expect(groups[0].names).toContain("Guest of Rao family");
    expect(moveGroups(request, null)).toEqual([]);
  });
});

describe("readableMessage", () => {
  it("swaps the ids a problem refers to for names and leaves other words alone", () => {
    const named: SolveRequest = {
      eventId: "e",
      tables: [{ id: "T03", name: "Table 3", capacity: 2 }],
      parties: [{ id: "P004", name: "Khanna family" }],
      guests: [{ id: "G10", name: "Ramesh Chacha" }],
    };
    const problem = {
      code: "X",
      severity: "error" as const,
      message: "Family P004 must sit at table T03 (G10, G11).",
      guestIds: ["G10", "G11"],
      partyIds: ["P004"],
      tableIds: ["T03"],
    };
    expect(readableMessage(problem, named)).toBe("Khanna family must sit at Table 3 (Ramesh Chacha, G11).");
  });
});
