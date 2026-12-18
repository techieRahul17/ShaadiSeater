import type { Guest, Party, Plan, SolveRequest, Table } from "../api/types";

export const WARM_TARGET = 7;

/** 0 (door, icy blue) .. 5 (cream) .. 10 (fireplace, marigold). */
export function warmthColor(warmth: number): string {
  const w = Math.max(0, Math.min(10, warmth));
  // Fade through cream rather than around the colour wheel, which would turn mid-room tables green.
  const cold = w < 5;
  const strength = Math.abs(w - 5) / 5;
  return `hsl(${cold ? 210 : 35} ${(45 + 40 * strength).toFixed(0)}% ${(95 - (cold ? 13 : 23) * strength).toFixed(0)}%)`;
}

export interface GuestChip {
  id: string;
  name: string;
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
        elderly: !!g.elderly,
        wheelchair: !!g.wheelchair,
        warmthPriority: !!g.warmthPriority,
        keepApart: (g.keepApart ?? []).length > 0,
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
export function signatureChecks(request: SolveRequest, plan: Plan): ConstraintCheck[] {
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
    { label: "Elderly & warmth-priority guests warm", ok: warmOk.length, total: needWarm.length },
    { label: "Wheelchair users at accessible tables", ok: wheelOk.length, total: wheel.length },
    { label: "Keep-apart pairs apart", ok: apartOk, total: pairs.size },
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
