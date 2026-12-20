import { describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { countMoves, moveGroups, readableMessage, repairing, seatIndex, seatsBefore, signatureChecks, tableViews, warmthColor, withGuests, movesWith, offLimits } from "./plan";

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
  it("goes from cool blue at the door to amber at the fire and clamps", () => {
    expect(warmthColor(0)).toBe(warmthColor(-5));
    expect(warmthColor(10)).toBe(warmthColor(42));
    expect(warmthColor(0)).toBe("rgb(185, 209, 238)");
    expect(warmthColor(10)).toBe("rgb(242, 163, 58)");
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

describe("adding late guests", () => {
  it("builds an incremental request on top of the current plan", () => {
    const next = repairing(withGuests(request, { parties: [{ id: "L" }], guests: [{ id: "LATE", partyId: "L" }] }), plan);
    expect(next.mode).toBe("incremental");
    expect(next.baseVersion).toBe(2);
    expect(next.previousAssignments).toBe(plan.assignments);
    expect(next.guests.at(-1)?.id).toBe("LATE");
    expect(next.parties?.map((p) => p.id)).toEqual(["P", "L"]);
  });
});

describe("keep-apart markers", () => {
  it("names the other guest on both sides when only one lists the rule", () => {
    const pair: SolveRequest = {
      eventId: "e",
      tables: [{ id: "T", capacity: 3 }],
      guests: [{ id: "A", name: "Asha", keepApart: ["B"] }, { id: "B", name: "Bina" }, { id: "C", name: "Charu" }],
    };
    const [view] = tableViews(pair, { ...plan, assignments: { A: "T", B: "T", C: "T" } });
    expect(view.guests.map((g) => g.apartFrom)).toEqual([["Bina"], ["Asha"], []]);
  });
});

describe("seatIndex", () => {
  it("sorts by name and tells guests with the same name apart", () => {
    const list: SolveRequest = {
      eventId: "e",
      tables: [
        { id: "T1", name: "Table 1", capacity: 3 },
        { id: "T2", name: "Table 2", capacity: 3 },
      ],
      parties: [{ id: "P" }],
      guests: [
        { id: "1", name: "Ravi Iyer", partyId: "P" },
        { id: "2", name: "Zoya Khan" },
        { id: "3", name: "Meena Iyer", partyId: "P" },
        { id: "4", name: "Ravi Iyer" },
      ],
    };
    const index = seatIndex(tableViews(list, { ...plan, assignments: { "1": "T1", "2": "T1", "3": "T1", "4": "T2" } }));
    expect(index.map((e) => [e.name, e.table, e.companion])).toEqual([
      ["Meena Iyer", "1", undefined],
      ["Ravi Iyer", "1", "Meena Iyer"],
      ["Ravi Iyer", "2", undefined],
      ["Zoya Khan", "1", undefined],
    ]);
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

describe("repair compared with starting again", () => {
  it("rebuilds the seats people had before the late change", () => {
    expect(seatsBefore(plan)).toEqual({ GRAN: "WARM", WC: "DOOR", U1: "WARM", U2: "WARM" });
  });

  it("counts everyone who would change table, and ignores the newcomers", () => {
    const before = seatsBefore(plan);
    expect(countMoves(before, plan)).toBe(1);
    expect(countMoves(before, { assignments: { GRAN: "DOOR", WC: "WARM", U1: "WARM", U2: "DOOR", PLUS: "DOOR" } })).toBe(3);
  });
});

describe("moving a guest by hand", () => {
  const request: SolveRequest = {
    eventId: "e",
    parties: [
      { id: "P1", name: "Rao family", keepTogether: true },
      { id: "P2", name: "Friends", keepTogether: false },
    ],
    tables: [
      { id: "T1", capacity: 8, accessible: true },
      { id: "T2", capacity: 2, accessible: true },
      { id: "T3", capacity: 8 },
      { id: "T4", capacity: 4, accessible: true },
    ],
    guests: [
      { id: "A", partyId: "P1", wheelchair: true, rsvp: "yes" },
      { id: "B", partyId: "P1", rsvp: "yes" },
      { id: "C", partyId: "P1", rsvp: "yes" },
      { id: "D", partyId: "P1", rsvp: "no" },
      { id: "E", partyId: "P2", name: "Esha", rsvp: "yes", keepApart: ["B"], locked: true, tableId: "T4" },
      { id: "F", partyId: "P2", rsvp: "yes" },
    ],
  };

  it("takes along a family that sits together, without those who declined", () => {
    expect(movesWith(request, "B")).toEqual(["A", "B", "C"]);
    expect(movesWith(request, "F")).toEqual(["F"]);
  });

  it("rules out tables that can never work, and says why", () => {
    expect([...offLimits(request, ["A", "B", "C"])]).toEqual([
      ["T2", "Only 2 seats"],
      ["T3", "Not step-free"],
      ["T4", "Esha stays there"],
    ]);
    expect(offLimits(request, ["F"]).size).toBe(0);
  });
});
