import type { Guest, Party, Plan, Problem, SolveRequest, Table } from "../api/types";

export const WARM_TARGET = 7;

/** Night blue at the door, plum mid-room, marigold at the fire. Also used for the legend scale. */
export const HEAT_STOPS: readonly (readonly [warmth: number, rgb: readonly [number, number, number]])[] = [
  [0, [27, 38, 89]],
  [3, [69, 56, 124]],
  [5, [142, 66, 118]],
  [7, [212, 98, 66]],
  [10, [248, 182, 64]],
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
  partyName?: string;
  elderly: boolean;
  wheelchair: boolean;
  warmthPriority: boolean;
  keepApart: boolean;
  tentative: boolean;
  moved: boolean;
  isNew: boolean;
  movedFrom?: string;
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
  const apart = new Set(request.guests.flatMap((g) => (g.keepApart?.length ? [g.id, ...g.keepApart] : [])));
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
        partyName: g.partyId ? parties.get(g.partyId)?.name : undefined,
        elderly: !!g.elderly,
        wheelchair: !!g.wheelchair,
        warmthPriority: !!g.warmthPriority,
        keepApart: apart.has(gid),
        tentative: g.rsvp === "pending" || g.rsvp === undefined,
        moved: moved.has(gid),
        isNew: fresh.has(gid),
        movedFrom: moved.get(gid),
      };
    }),
  }));
}

export interface ConstraintCheck {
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
    if (plan.assignments[a] !== plan.assignments[b]) apartOk += 1;
  }

  return [
    { label: "Warm seats for those who need them", ok: warmOk.length, total: needWarm.length },
    { label: "Wheelchair users at tables they can reach", ok: wheelOk.length, total: wheel.length },
    { label: "Keep-apart pairs at different tables", ok: apartOk, total: pairs.size },
  ];
}

/** Build the re-solve request for a late RSVP: same event, new guests, keep the plan people already saw. */
export function withLateGuests(
  base: SolveRequest,
  plan: Plan,
  late: { parties?: Party[]; guests: Guest[] },
): SolveRequest {
  return {
    ...base,
    mode: "incremental",
    baseVersion: plan.version,
    parties: [...(base.parties ?? []), ...(late.parties ?? [])],
    guests: [...base.guests, ...late.guests],
    previousAssignments: plan.assignments,
  };
}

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
