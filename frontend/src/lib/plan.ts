import type { Guest, Meal, Party, Plan, Problem, SolveRequest, Table } from "../api/types";

export const WARM_TARGET = 7;

/** Cool blue at the door, linen mid-room, amber at the fire. Also used for the legend scale. */
export const HEAT_STOPS: readonly (readonly [warmth: number, rgb: readonly [number, number, number]])[] = [
  [0, [185, 209, 238]],
  [5, [241, 239, 234]],
  [10, [242, 163, 58]],
];

export function warmthColor(warmth: number): string {
  const w = Math.max(0, Math.min(10, warmth));
  const hi = Math.max(
    1,
    HEAT_STOPS.findIndex(([stop]) => stop >= w),
  );
  const [w0, from] = HEAT_STOPS[hi - 1];
  const [w1, to] = HEAT_STOPS[hi];
  const t = (w - w0) / (w1 - w0);
  return `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * t)).join(", ")})`;
}

export interface GuestChip {
  id: string;
  name: string;
  partyId?: string;
  partyName?: string;
  elderly: boolean;
  wheelchair: boolean;
  warmthPriority: boolean;
  /** Names of the guests this one must not share a table with. */
  apartFrom: string[];
  tentative: boolean;
  moved: boolean;
  isNew: boolean;
  movedFrom?: string;
  meal?: Meal;
  /** The planner asked for this table. */
  pinned: boolean;
}

export interface TableView {
  id: string;
  name: string;
  x: number;
  y: number;
  capacity: number;
  warmth: number;
  accessible: boolean;
  zone: string;
  guests: GuestChip[];
}

export function guestName(g: Guest, parties: Map<string, Party>): string {
  if (g.name) return g.name;
  const host = g.partyId ? parties.get(g.partyId)?.name : undefined;
  return `Guest of ${host ?? "unknown host"}`;
}

/** Join the request (names, flags, positions) with a plan (who sits where, who moved). */
export function tableViews(request: SolveRequest, plan?: Plan | null): TableView[] {
  const guests = new Map(request.guests.map((g) => [g.id, g]));
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const moved = new Map((plan?.moved ?? []).map((m) => [m.guestId, m.from]));
  const fresh = new Set(plan?.newlySeated ?? []);
  // The rule is mutual even when only one of the two guests lists it.
  const apart = new Map<string, Set<string>>();
  for (const g of request.guests) {
    for (const other of g.keepApart ?? []) {
      apart.set(g.id, (apart.get(g.id) ?? new Set()).add(other));
      apart.set(other, (apart.get(other) ?? new Set()).add(g.id));
    }
  }
  const byTable = new Map<string, string[]>();
  for (const [gid, tid] of Object.entries(plan?.assignments ?? {})) {
    byTable.set(tid, [...(byTable.get(tid) ?? []), gid]);
  }
  return request.tables.map((t: Table, i) => ({
    id: t.id,
    name: t.name ?? t.id,
    x: t.x ?? (i % 8) * 3,
    y: t.y ?? Math.floor(i / 8) * 3,
    capacity: t.capacity,
    warmth: t.warmth ?? 5,
    accessible: !!t.accessible,
    zone: t.zone ?? "center",
    guests: (byTable.get(t.id) ?? []).sort().map((gid) => {
      const g = guests.get(gid) ?? { id: gid };
      return {
        id: gid,
        name: guestName(g, parties),
        partyId: g.partyId ?? undefined,
        partyName: g.partyId ? parties.get(g.partyId)?.name : undefined,
        elderly: !!g.elderly,
        wheelchair: !!g.wheelchair,
        warmthPriority: !!g.warmthPriority,
        apartFrom: [...(apart.get(gid) ?? [])].map((id) => guestName(guests.get(id) ?? { id }, parties)),
        tentative: g.rsvp === "pending" || g.rsvp === undefined,
        moved: moved.has(gid),
        isNew: fresh.has(gid),
        movedFrom: moved.get(gid),
        meal: g.meal ?? undefined,
        pinned: !!g.locked,
      };
    }),
  }));
}

export type Need = "warm" | "wheelchair" | "apart" | "pending";

export function hasNeed(g: GuestChip, need: Need): boolean {
  if (need === "warm") return g.elderly || g.warmthPriority;
  if (need === "wheelchair") return g.wheelchair;
  if (need === "apart") return g.apartFrom.length > 0;
  return g.tentative;
}

/** Everyone who changes table when this guest does: their family, if it sits together. */
export function movesWith(request: SolveRequest, guestId: string): string[] {
  const guest = request.guests.find((g) => g.id === guestId);
  const family = guest?.partyId && request.parties?.find((p) => p.id === guest.partyId)?.keepTogether;
  return family ? request.guests.filter((g) => g.partyId === guest.partyId && g.rsvp !== "no").map((g) => g.id) : [guestId];
}

/** Tables these guests can never sit at, and why. The solver has the last word on the rest. */
export function offLimits(request: SolveRequest, ids: string[]): Map<string, string> {
  const group = request.guests.filter((g) => ids.includes(g.id));
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const why = new Map<string, string>();
  for (const t of request.tables) {
    const staying = request.guests.filter((g) => g.locked && g.tableId === t.id && g.rsvp !== "no" && !ids.includes(g.id));
    const rival = staying.find((s) => group.some((g) => g.keepApart?.includes(s.id) || s.keepApart?.includes(g.id)));
    if (group.some((g) => g.wheelchair) && !t.accessible) why.set(t.id, "Not step-free");
    else if (t.capacity < group.length) why.set(t.id, `Only ${t.capacity} seats`);
    else if (rival) why.set(t.id, `${guestName(rival, parties)} stays there`);
    else if (t.capacity < group.length + staying.length) why.set(t.id, "Too many guests stay there");
  }
  return why;
}

export interface ConstraintCheck {
  need: Need;
  label: string;
  ok: number;
  total: number;
}

/** The three signature constraints, counted from the plan so the UI can show them at a glance. */
export function signatureChecks(request: SolveRequest, plan: Pick<Plan, "assignments">): ConstraintCheck[] {
  const tables = new Map(request.tables.map((t) => [t.id, t]));
  const attending = request.guests.filter((g) => g.rsvp !== "no");
  const seatOf = (g: Guest) => tables.get(plan.assignments[g.id] ?? "");

  const needWarm = attending.filter((g) => g.elderly || g.warmthPriority);
  const warmOk = needWarm.filter((g) => {
    const t = seatOf(g);
    return !!t && (t.warmth ?? 5) >= WARM_TARGET && t.zone !== "door";
  });

  const wheel = attending.filter((g) => g.wheelchair);
  const wheelOk = wheel.filter((g) => !!seatOf(g)?.accessible);

  const ids = new Set(attending.map((g) => g.id));
  const pairs = new Set<string>();
  for (const g of attending) {
    for (const other of g.keepApart ?? []) {
      if (ids.has(other)) pairs.add([g.id, other].sort().join("|"));
    }
  }
  let apartOk = 0;
  for (const p of pairs) {
    const [a, b] = p.split("|");
    if (plan.assignments[a] && plan.assignments[b] && plan.assignments[a] !== plan.assignments[b]) apartOk += 1;
  }

  return [
    { need: "warm", label: "Warm seats", ok: warmOk.length, total: needWarm.length },
    { need: "wheelchair", label: "Wheelchair access", ok: wheelOk.length, total: wheel.length },
    { need: "apart", label: "Keep-apart pairs", ok: apartOk, total: pairs.size },
  ];
}

/** Re-solve the same event around the plan people have already seen. */
export function repairing(request: SolveRequest, plan: Plan): SolveRequest {
  return { ...request, mode: "incremental", baseVersion: plan.version, previousAssignments: plan.assignments };
}

/** Put everyone back where an earlier plan had them, as a new version. Nothing to search for, nobody to move. */
export function backTo(request: SolveRequest, earlier: Plan, now: Plan): SolveRequest {
  return { ...repairing(request, now), previousAssignments: earlier.assignments, options: { ...request.options, tries: 1, iterations: 0, maxChurn: 0 } };
}

/** Where everyone sat before this plan's late changes, for the guests still on the list. */
export function seatsBefore(plan: Plan): Record<string, string> {
  const before = { ...plan.assignments };
  for (const id of plan.newlySeated) delete before[id];
  for (const { guestId, from } of plan.moved) before[guestId] = from;
  return before;
}

/** How many of those guests sit at a different table in another plan. */
export const countMoves = (before: Record<string, string>, plan: Pick<Plan, "assignments">) =>
  Object.entries(before).filter(([id, table]) => plan.assignments[id] !== table).length;

export interface MoveGroup {
  from: string;
  to: string;
  names: string[];
}

/** Guests who changed table, grouped by journey, biggest group first. */
export function moveGroups(request: SolveRequest, plan: Plan | null): MoveGroup[] {
  const guests = new Map(request.guests.map((g) => [g.id, g]));
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const groups = new Map<string, MoveGroup>();
  for (const { guestId, from, to } of plan?.moved ?? []) {
    const key = JSON.stringify([from, to]);
    const group = groups.get(key) ?? { from, to, names: [] };
    group.names.push(guestName(guests.get(guestId) ?? { id: guestId }, parties));
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.names.length - a.names.length);
}

/** The API's messages use ids. Planners know people by name, so swap in the names a problem refers to. */
export function readableMessage(problem: Problem, request: SolveRequest): string {
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const names = new Map<string, string>();
  for (const g of request.guests) if (problem.guestIds?.includes(g.id)) names.set(g.id, guestName(g, parties));
  for (const p of request.parties ?? []) if (problem.partyIds?.includes(p.id) && p.name) names.set(p.id, p.name);
  for (const t of request.tables) if (problem.tableIds?.includes(t.id) && t.name) names.set(t.id, t.name);
  // "Family P004" becomes "Khanna family", not "Family Khanna family".
  return problem.message.replace(
    /(?:\b(?:Family|[Tt]able) )?([\w-]+)/g,
    (whole: string, id: string) => names.get(id) ?? whole,
  );
}

export interface IndexEntry {
  id: string;
  name: string;
  table: string;
  /** Someone at the same table, shown when several guests share a name. */
  companion?: string;
}

/** Everyone from A to Z with their table. Names found at several tables get a companion so nobody goes to the wrong table. */
export function seatIndex(views: TableView[]): IndexEntry[] {
  const key = (name: string) => name.toLocaleLowerCase();
  const tables = new Map<string, Set<string>>();
  for (const t of views) for (const g of t.guests) tables.set(key(g.name), (tables.get(key(g.name)) ?? new Set()).add(t.id));
  return views
    .flatMap((t) =>
      t.guests.map((g) => {
        const others = t.guests.filter((o) => key(o.name) !== key(g.name) && !o.name.startsWith("Guest of "));
        const companion = others.find((o) => o.partyId && o.partyId === g.partyId) ?? others[0];
        const repeated = tables.get(key(g.name))!.size > 1;
        return { id: g.id, name: g.name, table: shortName(t.name), companion: repeated ? companion?.name.split(" ").slice(0, 2).join(" ") : undefined };
      }),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.table.localeCompare(b.table, undefined, { numeric: true }));
}

/** "Table 31" is written as "31" where the context already says it is a table. */
export const shortName = (tableName: string) => tableName.replace(/^Table /, "");

/** The guest list part of a request with late guests added. */
export function withGuests(base: SolveRequest, added: { parties?: Party[]; guests: Guest[] }): SolveRequest {
  return { ...base, parties: [...(base.parties ?? []), ...(added.parties ?? [])], guests: [...base.guests, ...added.guests] };
}
