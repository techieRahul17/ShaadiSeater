import { describe, expect, it } from "vitest";
import type { AssistantAction, Plan, SolveRequest } from "../api/types";
import { applyActions, examples, questionFor, whatHappened, whoAre, whyNot } from "./assistant";
import { demoWedding, withRules } from "./events";
import { backTo } from "./plan";

const hall: SolveRequest = {
  eventId: "e",
  tables: [
    { id: "T1", name: "Table 1", capacity: 4, warmth: 2, zone: "door" },
    { id: "T2", name: "Table 2", capacity: 4, warmth: 9 },
    { id: "T3", name: "Table 3", capacity: 8, warmth: 5, accessible: true },
  ],
  parties: [
    { id: "P1", name: "Rao family (bride's side)", keepTogether: true },
    { id: "P2", name: "Ramesh Chacha's family" },
  ],
  guests: [
    { id: "A", name: "Asha Rao", partyId: "P1", rsvp: "yes", elderly: true },
    { id: "B", name: "Bala Rao", partyId: "P1", rsvp: "yes", locked: true, tableId: "T2" },
    { id: "C", name: "Ramesh Chacha", partyId: "P2", rsvp: "yes", keepApart: ["A"] },
    { id: "D", name: "Geeta Chachi", partyId: "P2", rsvp: "yes" },
    { id: "E", name: "Esha", rsvp: "no", replied: true },
  ],
};
const planned = (assignments: Record<string, string>, extra: Partial<Plan> = {}) =>
  ({ version: 1, assignments, moved: [], newlySeated: [], ...extra }) as unknown as Plan;
const before = { request: hall, plan: planned({ A: "T2", B: "T2", C: "T3", D: "T3" }) };

const guest = (list: SolveRequest, id: string) => list.guests.find((g) => g.id === id)!;
const told = (actions: AssistantAction[], plan: Plan) => {
  const change = applyActions(hall, actions);
  return whatHappened(actions, change, before, { request: change.list, plan });
};

describe("what the assistant is told", () => {
  it("has names, seats and needs, and the keep-apart rule on both sides", () => {
    const asked = questionFor("hi", [], before);
    expect(asked.guests[0]).toEqual({ id: "A", name: "Asha Rao", rsvp: "yes", partyId: "P1", tableId: "T2", needs: ["elderly"], apartFrom: ["C"] });
    expect(asked.guests[1].needs).toEqual(["pinned to this table"]);
    expect(asked.guests[4]).toEqual({ id: "E", name: "Esha", rsvp: "no" });
  });

  it("suggests sentences about this very guest list", () => {
    const seats = Object.fromEntries(demoWedding.guests.map((g, i) => [g.id, demoWedding.tables[i % 40].id]));
    const said = examples({ request: demoWedding, plan: planned(seats) });
    expect(said).toHaveLength(5);
    expect(said[0]).toMatch(/^Seat .* at table \d+$/);
  });
});

describe("writing actions into the guest list", () => {
  it("adds new guests to the family that is already there", () => {
    const home = hall.parties![0];
    const { list, about } = applyActions(hall, [{ type: "add_guests", family: home.name!, names: ["Rohan", "Tara"] }]);
    expect(list.parties).toHaveLength(hall.parties!.length);
    expect([...about].map((id) => guest(list, id).partyId)).toEqual([home.id, home.id]);
  });

  it("pins a seat, and lets go of an old pin in the same family", () => {
    const { list, about } = applyActions(hall, [{ type: "seat", guestIds: ["A"], tableId: "T3" }]);
    expect(guest(list, "A")).toMatchObject({ locked: true, tableId: "T3" });
    expect(guest(list, "B").locked).toBeUndefined();
    expect([...about]).toEqual(["A"]);
    expect(guest(hall, "B").locked).toBe(true);
  });

  it("adds and removes keep-apart rules from both sides", () => {
    const on = applyActions(hall, [{ type: "keep_apart", guestIds: ["B"], otherIds: ["C", "D"], on: true }]).list;
    expect(guest(on, "B").keepApart).toEqual(["C", "D"]);
    const off = applyActions(hall, [{ type: "keep_apart", guestIds: ["A"], otherIds: ["C"], on: false }]).list;
    expect(guest(off, "C").keepApart).toEqual([]);
  });

  it("notes needs, replies and families", () => {
    const { list, seekWarmth } = applyActions(hall, [
      { type: "need", guestIds: ["D"], need: "warm", on: true },
      { type: "attendance", guestIds: ["E"], coming: true },
      { type: "keep_family_together", partyId: "P2", on: true },
      { type: "add_guests", family: "Verma family", names: ["Ravi Verma", "Tara Verma"] },
    ]);
    expect(seekWarmth).toEqual(["D"]);
    expect(guest(list, "E")).toMatchObject({ rsvp: "yes", replied: true });
    expect(list.parties!.map((p) => [p.id, p.keepTogether])).toEqual([["P1", true], ["P2", true], ["P003", true]]);
    expect(list.guests.slice(-2).map((g) => [g.id, g.name, g.partyId])).toEqual([["G0006", "Ravi Verma", "P003"], ["G0007", "Tara Verma", "P003"]]);
  });

  it("drops a pin when its table is no longer in the hall", () => {
    const smaller = withRules({ ...hall, tables: [hall.tables[0]] }, "e");
    expect(guest(smaller, "B").locked).toBeUndefined();
    expect(guest(withRules(hall, "e"), "B")).toMatchObject({ locked: true, tableId: "T2" });
  });

  it("undoes by putting everyone back, as a newer version", () => {
    const back = backTo(hall, before.plan, planned({ A: "T1" }, { version: 7 }));
    expect(back).toMatchObject({ mode: "incremental", baseVersion: 7, previousAssignments: before.plan.assignments, options: { iterations: 0, maxChurn: 0 } });
  });
});

describe("what it says", () => {
  it("names people the way you would", () => {
    expect(whoAre(["A", "B"], hall)).toBe("the Rao family");
    expect(whoAre(["C", "D"], hall)).toBe("Ramesh Chacha's family");
    expect(whoAre(["A", "C"], hall)).toBe("Asha Rao and Ramesh Chacha");
    expect(whoAre(["A", "B", "C", "D", "E"], hall)).toBe("Asha Rao, Bala Rao and 3 others");
  });

  it("reports where people really are, who came along and who made room", () => {
    const moved = [
      { guestId: "A", from: "T2", to: "T1" },
      { guestId: "B", from: "T2", to: "T1" },
      { guestId: "D", from: "T3", to: "T2" },
    ];
    expect(told([{ type: "seat", guestIds: ["B"], tableId: "T1" }], planned({ A: "T1", B: "T1", C: "T3", D: "T2" }, { moved }))).toBe(
      "Bala Rao is at Table 1 now, with the rest of the family. Asha Rao needs a warm seat, and Table 1 isn't a warm table. 1 other guest changed table to make room.",
    );
  });

  it("admits when no warm seat was found", () => {
    const need: AssistantAction[] = [{ type: "need", guestIds: ["C"], need: "warm", on: true }];
    expect(told(need, planned({ C: "T3" }))).toMatch(/no warm table had room/);
    expect(told(need, planned({ C: "T2" }, { moved: [{ guestId: "C", from: "T3", to: "T2" }] }))).toBe(
      "Ramesh Chacha is at Table 2, one of the warm tables. Nobody else moved.",
    );
  });

  it("covers the other changes", () => {
    const same = planned(before.plan.assignments);
    expect(told([{ type: "keep_apart", guestIds: ["A"], otherIds: ["C"], on: true }], same)).toBe(
      "Asha Rao and Ramesh Chacha will never share a table. They are at Table 2 and Table 3.",
    );
    expect(told([{ type: "attendance", guestIds: ["C", "D"], coming: false }], planned({ A: "T2" }))).toBe(
      "Ramesh Chacha's family is not coming. Those 2 seats are free.",
    );
    expect(told([{ type: "seat", guestIds: ["C"], tableId: "T3" }], same)).toBe("Ramesh Chacha is already at Table 3, and will stay there.");
    expect(told([{ type: "add_guests", family: "", names: ["Ravi"] }], planned({ G0006: "T3" }, { newlySeated: ["G0006"] }))).toBe(
      "Ravi is on the list, at Table 3. Nobody else moved.",
    );
  });

  it("explains a refusal with names, not ids", () => {
    const result = { status: "INFEASIBLE" as const, problems: [{ code: "LOCKED_OVER_CAPACITY", message: "5 guests are locked to table T1, which seats 4.", severity: "error" as const, tableIds: ["T1"] }] };
    expect(whyNot({ request: hall, result })).toBe("I can't do that. 5 guests are meant for Table 1, which seats 4. Nothing was changed.");
  });
});
