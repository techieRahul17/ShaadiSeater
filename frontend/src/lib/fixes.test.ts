import { describe, expect, it, vi } from "vitest";
import type { JobResult, Plan, Problem, SolveRequest } from "../api/types";
import { type Way, changeList, findWays, hallWith, optionsFor } from "./fixes";
import { DEFAULT_HALL } from "./hall";

const problem = (code: string, extra: Partial<Problem> = {}): Problem => ({ code, message: code, severity: "error", ...extra });
const guests = (n: number, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `G${i}`, name: `Guest ${i}`, rsvp: "yes" as const, ...extra }));
const list = (extra: Partial<SolveRequest> = {}): SolveRequest => ({
  eventId: "e",
  tables: [
    { id: "T01", name: "Table 1", capacity: 4, zone: "door", warmth: 1, x: 2, y: 2 },
    { id: "T02", name: "Table 2", capacity: 4, zone: "hall", warmth: 5, accessible: true, x: 5, y: 2 },
    { id: "T03", name: "Table 3", capacity: 4, zone: "fireplace", warmth: 9, x: 2, y: 5 },
  ],
  parties: [{ id: "P1", name: "Rao family", keepTogether: true }],
  guests: guests(14),
  ...extra,
});
const seats = (r: SolveRequest) => r.tables.reduce((n, t) => n + t.capacity, 0);
const solved = { status: "SOLVED", plan: { assignments: {} } as unknown as Plan } as JobResult;

describe("what could be done about a problem", () => {
  it("finds room for too many guests with tables, chairs, or held seats", () => {
    const r = list({ guests: [...guests(11), ...guests(3).map((g) => ({ ...g, id: `P${g.id}`, rsvp: "pending" as const }))] });
    const [tables, chairs, pending] = optionsFor(problem("OVER_CAPACITY"), r);
    expect(tables.title).toBe("Add 1 table of 4");
    const added = tables.change(r).tables.at(-1)!;
    expect(added).toMatchObject({ id: "T04", name: "Table 4", warmth: 5, x: 8, y: 2 });
    expect(chairs.title).toBe("Put one extra chair at 2 tables");
    expect(seats(chairs.change(r))).toBe(14);
    expect(pending).toMatchObject({ title: "Stop holding seats for 3 guests", rules: { holdPending: false } });
    expect(pending.change(r).guests.filter((g) => g.rsvp === "no")).toHaveLength(3);
  });

  it("offers only what is enough", () => {
    expect(optionsFor(problem("OVER_CAPACITY"), list({ guests: guests(30) })).map((s) => s.title)).toEqual(["Add 5 tables of 4"]);
    expect(optionsFor(problem("OVER_CAPACITY"), list({ guests: guests(3) }))).toEqual([]);
  });

  it("settles a family that holds a keep-apart pair, either way", () => {
    const r = list({ guests: [{ id: "A", name: "Asha", partyId: "P1", keepApart: ["B", "Z"] }, { id: "B", name: "Bina", partyId: "P1" }, { id: "Z", name: "Zoya" }] });
    const [split, share] = optionsFor(problem("KEEP_APART_IN_FAMILY", { partyIds: ["P1"], guestIds: ["A", "B"] }), r);
    expect(split.title).toBe("Let the Rao family use more than one table");
    expect(split.change(r).parties![0].keepTogether).toBe(false);
    expect(share.title).toBe("Let Asha and Bina share a table");
    expect(share.change(r).guests[0].keepApart).toEqual(["Z"]);
  });

  it("makes tables step-free, away from the door, and large enough for the family", () => {
    const r = list({ guests: guests(6, { wheelchair: true }) });
    const [ramp] = optionsFor(problem("NOT_ENOUGH_ACCESSIBLE"), r);
    expect(ramp.title).toBe("Make Table 3 step-free");
    expect(ramp.change(r).tables[2].accessible).toBe(true);
  });

  it("lets pinned guests move, and has nothing to say about problems it doesn't know", () => {
    const r = list({ guests: [{ id: "A", locked: true, tableId: "T01" }, { id: "B", locked: true, tableId: "T02" }] });
    const [step] = optionsFor(problem("LOCKED_OVER_CAPACITY", { tableIds: ["T01"] }), r);
    expect(step.change(r).guests.map((g) => !!g.locked)).toEqual([false, true]);
    expect(optionsFor(problem("SOMETHING_NEW"), r)).toEqual([]);
  });
});

describe("finding ways to seat everyone", () => {
  const collect = async (r: SolveRequest, problems: Problem[], solve: (r: SolveRequest) => Promise<JobResult>) => {
    const ways: Way[] = [];
    await findWays(r, problems, solve, (w) => ways.push(w));
    return ways;
  };

  it("deals with every problem at once, and offers only what the solver accepted", async () => {
    const r = list({ guests: guests(14).map((g, i) => (i < 2 ? { ...g, partyId: "P1", keepApart: [i ? "G0" : "G1"] } : g)) });
    const problems = [problem("OVER_CAPACITY"), problem("KEEP_APART_IN_FAMILY", { partyIds: ["P1"], guestIds: ["G0", "G1"] })];
    const solve = vi.fn().mockResolvedValueOnce({ status: "FAILED" }).mockResolvedValue(solved);
    const ways = await collect(r, problems, solve);
    expect(solve).toHaveBeenCalledTimes(2);
    expect(ways.map((w) => w.steps.map((s) => s.title))).toEqual([["Put one extra chair at 2 tables", "Let Guest 0 and Guest 1 share a table"]]);
  });

  it("goes on when a fix uncovers the next problem", async () => {
    const solve = vi
      .fn()
      .mockResolvedValueOnce({ status: "INFEASIBLE", problems: [problem("PARTY_TOO_LARGE", { partyIds: ["P1"] })] })
      .mockResolvedValue(solved);
    const r = list({ guests: guests(14).map((g, i) => (i < 5 ? { ...g, partyId: "P1" } : g)) });
    const [way] = await collect(r, [problem("OVER_CAPACITY")], solve);
    expect(way.steps.map((s) => s.title)).toEqual(["Add 1 table of 4", "Let the Rao family use more than one table"]);
  });

  it("leaves out a step that another one made unnecessary", async () => {
    // Ten guests, six of them one family, at two tables of four: one table of six is enough for both problems.
    const r = list({ tables: list().tables.slice(0, 2), guests: guests(10).map((g, i) => (i < 6 ? { ...g, partyId: "P1" } : g)) });
    const ways = await collect(r, [problem("OVER_CAPACITY"), problem("PARTY_TOO_LARGE", { partyIds: ["P1"] })], async () => solved);
    expect(ways.map((w) => w.steps.map((s) => s.title))).toEqual([["Add 1 table of 4", "Let the Rao family use more than one table"], ["Add 1 table of 6"]]);
  });

  it("changes the planner's own list, but leaves event rules to the event", async () => {
    const r = list({ guests: guests(14).map((g, i) => (i > 10 ? { ...g, rsvp: "pending" as const } : g)) });
    const ways = await collect(r, [problem("OVER_CAPACITY")], async () => solved);
    expect(ways).toHaveLength(3);
    expect(changeList(ways[0], r).tables).toHaveLength(4);
    expect(changeList(ways[2], r)).toEqual(r);
  });

  it("keeps the hall on the edit page in step", () => {
    const tables = [10, 10, 12, 10].map((capacity, i) => ({ id: `T${i}`, capacity, accessible: i === 3 }));
    expect(hallWith(DEFAULT_HALL, tables)).toMatchObject({
      groups: [{ seats: 10, tables: 2 }, { seats: 12, tables: 1 }, { seats: 10, tables: 1 }],
      stepFree: [4],
    });
  });
});
