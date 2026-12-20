import type { Guest, JobResult, Plan, Problem, SolveRequest, Table } from "../api/types";
import type { Rules } from "./events";
import type { HallPlan } from "./hall";
import { guestName, shortName } from "./plan";

/** One thing the planner could do about one problem. */
export interface Step {
  key: string;
  title: string;
  detail: string;
  change: (request: SolveRequest) => SolveRequest;
  /** Kept as a rule of the event, not as a change to its guest list. */
  rules?: Partial<Rules>;
}

/** Steps that deal with every problem together. Only offered once the solver has seated everyone with them. */
export interface Way {
  key: string;
  steps: Step[];
  request: SolveRequest;
  plan: Plan;
}

export const MAX_WAYS = 3;
const MAX_ROUNDS = 4;
const MAX_TABLES = 300;
const MAX_CHAIRS = 20;

const coming = (r: SolveRequest) => r.guests.filter((g) => g.rsvp !== "no");
const isPending = (g: Guest) => (g.rsvp ?? "pending") === "pending";
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const patch = (ids: Set<string>, change: (g: Guest) => Partial<Guest>) => (r: SolveRequest): SolveRequest => ({
  ...r,
  guests: r.guests.map((g) => (ids.has(g.id) ? { ...g, ...change(g) } : g)),
});

/** "Tables 4, 5, 6 and 9 more" */
function tableList(tables: Table[]): string {
  const names = tables.map((t) => shortName(t.name ?? t.id));
  const shown = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names;
  return `${names.length === 1 ? "Table" : "Tables"} ${shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]}`;
}

function commonSize(tables: Table[]): number {
  const sizes = new Map<number, number>();
  for (const t of tables) sizes.set(t.capacity, (sizes.get(t.capacity) ?? 0) + 1);
  return [...sizes].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 10;
}

/** New tables go at the end of the rows, as warm as their neighbour, starting from the middle of the hall. */
function addTables(r: SolveRequest, needed: number, accessible = false, smallest = 0): Step[] {
  const size = Math.max(commonSize(r.tables), smallest);
  const n = Math.ceil(needed / size);
  if (!r.tables.length || r.tables.length + n > MAX_TABLES || size > MAX_CHAIRS) return [];
  const x = (t: Table) => t.x ?? 0;
  const y = (t: Table) => t.y ?? 0;
  const rows = [...new Set(r.tables.map(y))].sort((a, b) => a - b);
  const middle = (rows.length - 1) / 2;
  const order = [...rows].sort((a, b) => Math.abs(rows.indexOf(a) - middle) - Math.abs(rows.indexOf(b) - middle));
  const ids = new Set(r.tables.map((t) => t.id));
  const placed = [...r.tables];
  const added: Table[] = [];
  for (let i = 0, number = r.tables.length; i < n; i++) {
    let id: string;
    do id = `T${String(++number).padStart(2, "0")}`;
    while (ids.has(id));
    ids.add(id);
    const row = placed.filter((t) => y(t) === order[i % order.length]);
    const last = row.reduce((a, b) => (x(b) > x(a) ? b : a));
    const table: Table = {
      id,
      name: `Table ${number}`,
      capacity: size,
      warmth: last.warmth,
      accessible,
      zone: last.zone === "door" ? "hall" : last.zone,
      x: x(last) + 3,
      y: y(last),
    };
    placed.push(table);
    added.push(table);
  }
  return [
    {
      key: `tables:${n}x${size}${accessible ? ":step-free" : ""}`,
      title: `Add ${count(n, accessible ? "step-free table" : "table")} of ${size}`,
      detail: `${tableList(added)}, at the end of ${n === 1 ? "a row" : "the rows"}.`,
      change: (now) => ({ ...now, tables: [...now.tables, ...added] }),
    },
  ];
}

function addChairs(r: SolveRequest, needed: number): Step[] {
  const each = Math.ceil(needed / Math.max(r.tables.length, 1));
  if (each > 2) return [];
  const chosen = r.tables
    .filter((t) => t.capacity > 0 && t.capacity + each <= MAX_CHAIRS)
    .sort((a, b) => Number(a.zone === "door") - Number(b.zone === "door") || a.capacity - b.capacity)
    .slice(0, Math.ceil(needed / each));
  if (chosen.length * each < needed) return [];
  const ids = new Set(chosen.map((t) => t.id));
  return [
    {
      key: `chairs:${chosen.length}x${each}`,
      title: `Put ${each === 1 ? "one extra chair" : "two extra chairs"} at ${count(chosen.length, "table")}`,
      detail: `${tableList(r.tables.filter((t) => ids.has(t.id)))}. No new tables to hire.`,
      change: (now) => ({ ...now, tables: now.tables.map((t) => (ids.has(t.id) ? { ...t, capacity: t.capacity + each } : t)) }),
    },
  ];
}

function releaseSeats(r: SolveRequest, needed: number): Step[] {
  const waiting = coming(r).filter(isPending);
  if (waiting.length < needed || waiting.length === coming(r).length || waiting.some((g) => g.locked)) return [];
  return [
    {
      key: "pending",
      title: `Stop holding seats for ${count(waiting.length, "guest")}`,
      detail: "They haven't replied yet. You can still ask them on WhatsApp.",
      change: patch(new Set(waiting.map((g) => g.id)), () => ({ rsvp: "no" })),
      rules: { holdPending: false },
    },
  ];
}

const nameOfParty = (r: SolveRequest, id: string) => {
  const name = (r.parties ?? []).find((p) => p.id === id)?.name ?? "This family";
  // "the Rao family", but "Ramesh Chacha's family".
  return /family$/i.test(name) && !/['\u2019]s /.test(name) ? `the ${name}` : name;
};

function splitFamily(r: SolveRequest, id: string | undefined): Step[] {
  const party = (r.parties ?? []).find((p) => p.id === id && p.keepTogether);
  if (!party) return [];
  return [
    {
      key: `split:${party.id}`,
      title: `Let ${nameOfParty(r, party.id)} use more than one table`,
      detail: "They are still seated together as far as possible.",
      change: (now) => ({ ...now, parties: now.parties?.map((p) => (p.id === party.id ? { ...p, keepTogether: false } : p)) }),
    },
  ];
}

function dropKeepApart(r: SolveRequest, ids: string[] = []): Step[] {
  const set = new Set(ids);
  const pair = r.guests.filter((g) => set.has(g.id));
  if (pair.length < 2) return [];
  const parties = new Map((r.parties ?? []).map((p) => [p.id, p]));
  const names = pair.map((g) => guestName(g, parties));
  return [
    {
      key: `together:${ids.join()}`,
      title: `Let ${names.slice(0, -1).join(", ")} and ${names.at(-1)} share a table`,
      detail: "Only if they have made up. Their keep-apart rule is removed.",
      change: patch(set, (g) => ({ keepApart: g.keepApart?.filter((other) => !set.has(other)) })),
    },
  ];
}

function makeStepFree(r: SolveRequest, seats: number, smallest = 0): Step[] {
  const chosen: Table[] = [];
  let found = 0;
  const free = r.tables
    .filter((t) => !t.accessible && t.capacity >= smallest)
    .sort((a, b) => Number(a.zone === "door") - Number(b.zone === "door") || b.capacity - a.capacity || (b.warmth ?? 5) - (a.warmth ?? 5));
  for (const t of free) {
    if (found >= seats) break;
    chosen.push(t);
    found += t.capacity;
  }
  if (!chosen.length || found < seats) return [];
  const ids = new Set(chosen.map((t) => t.id));
  return [
    {
      key: `step-free:${[...ids].join()}`,
      title: `Make ${tableList(r.tables.filter((t) => ids.has(t.id)))} step-free`,
      detail: "Lay a ramp or clear a wide path, so a wheelchair can reach it.",
      change: (now) => ({ ...now, tables: now.tables.map((t) => (ids.has(t.id) ? { ...t, accessible: true } : t)) }),
    },
  ];
}

/** Seats at step-free tables that are missing: whole families count when they must stay together. */
function stepFreeShort(r: SolveRequest): number {
  const together = new Set((r.parties ?? []).filter((p) => p.keepTogether).map((p) => p.id));
  const guests = coming(r);
  const families = new Set(guests.filter((g) => g.wheelchair && together.has(g.partyId ?? "")).map((g) => g.partyId));
  const needed = guests.filter((g) => families.has(g.partyId) || (g.wheelchair && !together.has(g.partyId ?? ""))).length;
  return needed - r.tables.filter((t) => t.accessible).reduce((n, t) => n + t.capacity, 0);
}

function unpin(r: SolveRequest, problem: Problem): Step[] {
  const members = new Set(problem.partyIds);
  const pinned = r.guests.filter(
    (g) => g.locked && (problem.guestIds?.includes(g.id) || members.has(g.partyId ?? "") || (!problem.guestIds?.length && problem.tableIds?.includes(g.tableId ?? ""))),
  );
  if (!pinned.length) return [];
  return [
    {
      key: `unpin:${pinned.map((g) => g.id).join()}`,
      title: `Let ${count(pinned.length, "pinned guest")} be moved`,
      detail: "They were put at their table by hand.",
      change: patch(new Set(pinned.map((g) => g.id)), () => ({ locked: undefined, tableId: undefined })),
    },
  ];
}

/** What could be done about one problem, the least painful first. */
export function optionsFor(problem: Problem, r: SolveRequest): Step[] {
  const sizeOf = (id?: string) => coming(r).filter((g) => g.partyId === id).length;
  const family = problem.partyIds?.[0];
  switch (problem.code) {
    case "OVER_CAPACITY": {
      const over = coming(r).length - r.tables.reduce((n, t) => n + t.capacity, 0);
      return over > 0 ? [...addTables(r, over), ...addChairs(r, over), ...releaseSeats(r, over)] : [];
    }
    case "NOT_ENOUGH_ACCESSIBLE": {
      const short = stepFreeShort(r);
      return short > 0 ? [...makeStepFree(r, short), ...addTables(r, short, true)] : [];
    }
    case "PARTY_TOO_LARGE":
      return [...splitFamily(r, family), ...addTables(r, 1, false, sizeOf(family))];
    case "PARTY_TOO_LARGE_FOR_ACCESSIBLE":
      return [...makeStepFree(r, 1, sizeOf(family)), ...splitFamily(r, family)];
    case "KEEP_APART_IN_FAMILY":
      return [...splitFamily(r, family), ...dropKeepApart(r, problem.guestIds)];
    case "COULD_NOT_PLACE": {
      const stuck = r.guests.filter((g) => problem.guestIds?.includes(g.id));
      return [...addTables(r, 1, stuck.some((g) => g.wheelchair)), ...splitFamily(r, stuck.find((g) => g.partyId)?.partyId ?? undefined)];
    }
    default:
      return unpin(r, problem);
  }
}

const largest = (tables: Table[]) => Math.max(0, ...tables.map((t) => t.capacity));

/** Whether a problem is certainly gone. The solver has the last word; this only spots steps nobody needs. */
function settled(problem: Problem, r: SolveRequest): boolean {
  const family = problem.partyIds?.[0];
  const together = !!(r.parties ?? []).find((p) => p.id === family)?.keepTogether;
  const size = coming(r).filter((g) => g.partyId === family).length;
  switch (problem.code) {
    case "OVER_CAPACITY":
      return coming(r).length <= r.tables.reduce((n, t) => n + t.capacity, 0);
    case "NOT_ENOUGH_ACCESSIBLE":
      return stepFreeShort(r) <= 0;
    case "PARTY_TOO_LARGE":
      return !together || size <= largest(r.tables);
    case "PARTY_TOO_LARGE_FOR_ACCESSIBLE":
      return !together || size <= largest(r.tables.filter((t) => t.accessible));
    case "KEEP_APART_IN_FAMILY": {
      const pair = new Set(problem.guestIds);
      return !together || !coming(r).some((g) => pair.has(g.id) && g.keepApart?.some((id) => pair.has(id)));
    }
    default:
      return false;
  }
}

const apply = (steps: Step[], r: SolveRequest) => steps.reduce((now, s) => s.change(now), r);

/** Leave out steps that another one made unnecessary, such as extra chairs once a whole table was added. */
function needed(steps: Step[], problems: Problem[], start: SolveRequest): Step[] {
  let kept = steps;
  for (const step of steps) {
    const fewer = kept.filter((s) => s !== step);
    const request = apply(fewer, start);
    if (problems.every((p) => settled(p, request))) kept = fewer;
  }
  return kept;
}

/**
 * Look for up to three different ways to seat everyone, one after the other.
 * A fix can uncover the next problem, so each way goes on until the solver accepts it or nothing is left to try.
 */
export async function findWays(
  start: SolveRequest,
  problems: Problem[],
  solve: (request: SolveRequest) => Promise<JobResult>,
  onWay: (way: Way) => void,
  stopped: () => boolean = () => false,
): Promise<void> {
  const tried = new Set<string>();
  const ways = Math.min(MAX_WAYS, Math.max(0, ...problems.map((p) => optionsFor(p, start).length)));
  for (let i = 0; i < ways; i++) {
    let request = start;
    let left = problems;
    let seen: Problem[] = [];
    let steps: Step[] = [];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      for (const problem of left) {
        const options = optionsFor(problem, request);
        const step = options[i % options.length];
        if (!step) continue; // Something else may have dealt with it. The solver will say.
        request = step.change(request);
        steps.push(step);
      }
      seen = [...seen, ...left];
      steps = needed(steps, seen, start);
      request = apply(steps, start);
      const key = steps.map((s) => s.key).sort().join("|");
      if (!steps.length || tried.has(key)) break;
      tried.add(key);
      const result = await solve(request);
      if (stopped()) return;
      if (result.status === "SOLVED" && result.plan) {
        onWay({ key, steps, request, plan: result.plan });
        break;
      }
      if (result.status !== "INFEASIBLE") break;
      left = result.problems ?? [];
    }
  }
}

/** The steps as a change to the planner's own list. Event rules are kept apart from it. */
export const changeList = (way: Way, list: SolveRequest) => way.steps.reduce((r, s) => (s.rules ? r : s.change(r)), list);

/** The hall as the edit page describes it, once tables or chairs were added. */
export function hallWith(hall: HallPlan, tables: Table[]): HallPlan {
  const groups: HallPlan["groups"] = [];
  for (const { capacity: seats } of tables) {
    const last = groups.at(-1);
    if (last?.seats === seats) last.tables++;
    else groups.push({ seats, tables: 1 });
  }
  return { ...hall, groups, stepFree: tables.flatMap((t, i) => (t.accessible ? [i + 1] : [])) };
}
