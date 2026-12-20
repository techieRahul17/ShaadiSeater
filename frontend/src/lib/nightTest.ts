import type { Guest, Plan, SolveRequest, Table } from "../api/types";
import { EFFORTS } from "./events";
import { guestName, movesWith } from "./plan";

/** One thing that goes wrong on the night, and the guest list it leaves behind. */
export interface Surprise {
  title: string;
  detail: string;
  request: SolveRequest;
  /** Taken out of the hall by this surprise. */
  broken?: Table;
}

type Maker = (request: SolveRequest, seats: Record<string, string>) => Surprise | null;

const coming = (g: Guest) => g.rsvp !== "no";
const spare = (r: SolveRequest) => r.tables.reduce((n, t) => n + t.capacity, 0) - r.guests.filter(coming).length;
const change = (r: SolveRequest, ids: string[], patch: (g: Guest) => Partial<Guest>): SolveRequest => ({
  ...r,
  guests: r.guests.map((g) => (ids.includes(g.id) ? { ...g, ...patch(g) } : g)),
});

function names(r: SolveRequest) {
  const parties = new Map((r.parties ?? []).map((p) => [p.id, p]));
  return (g: Guest) => guestName(g, parties);
}

const NEWCOMERS = ["Nani Rathore", "Kabir Rathore", "Tara Rathore", "Dev Rathore", "Anika Rathore"];

const lateFamily: Maker = (r) => {
  const size = Math.min(NEWCOMERS.length, Math.floor(spare(r) / 2), ...r.tables.map((t) => t.capacity));
  if (size < 2) return null;
  const guests = NEWCOMERS.slice(0, size).map((name, i): Guest => ({ id: `NIGHT${i + 1}`, name, partyId: "NIGHT", rsvp: "yes", elderly: i === 0 }));
  return {
    title: `A family of ${size} turns up`,
    detail: "The Rathores never replied. Nani needs a warm table, and they all want to sit together.",
    request: { ...r, guests: [...r.guests, ...guests], parties: [...(r.parties ?? []), { id: "NIGHT", name: "Rathore family", keepTogether: true }] },
  };
};

const brokenTable: Maker = (r, seats) => {
  const held = new Set(r.guests.filter((g) => g.locked).map((g) => g.tableId));
  const at = (t: Table) => Object.values(seats).filter((id) => id === t.id).length;
  const broken = r.tables
    .filter((t) => !t.accessible && !held.has(t.id) && t.capacity <= spare(r) && at(t) > 0)
    .sort((a, b) => at(b) - at(a))[0];
  if (!broken || r.tables.length < 3) return null;
  return {
    title: `${broken.name ?? broken.id} breaks`,
    detail: `A leg gives way. ${at(broken)} guests need somewhere else to sit, now.`,
    request: { ...r, tables: r.tables.filter((t) => t !== broken) },
    broken,
  };
};

const argument: Maker = (r, seats) => {
  const name = names(r);
  const free = r.guests.filter((g) => coming(g) && g.name && g.partyId && !g.locked && !g.elderly && seats[g.id]);
  let best: { a: Guest; b: Guest; size: number } | null = null;
  for (const a of free) {
    for (const b of free) {
      if (a.id >= b.id || a.partyId === b.partyId || seats[a.id] !== seats[b.id]) continue;
      const size = Math.min(movesWith(r, a.id).length, movesWith(r, b.id).length);
      if (!best || size < best.size) best = { a, b, size };
    }
  }
  if (!best) return null;
  const { a, b } = best;
  return {
    title: "Two guests fall out",
    detail: `${name(a)} and ${name(b)} were at the same table. Not any more.`,
    request: change(r, [a.id], (g) => ({ keepApart: [...(g.keepApart ?? []), b.id] })),
  };
};

const ankle: Maker = (r, seats) => {
  const stepFree = new Set(r.tables.filter((t) => t.accessible).map((t) => t.id));
  const hurt = r.guests
    .filter((g) => coming(g) && g.name && !g.wheelchair && !g.locked && seats[g.id] && !stepFree.has(seats[g.id]))
    .sort((a, b) => movesWith(r, a.id).length - movesWith(r, b.id).length)[0];
  if (!hurt || !stepFree.size) return null;
  return {
    title: "Someone hurts an ankle dancing",
    detail: `${names(r)(hurt)} needs a wheelchair now, so only a step-free table will do.`,
    request: change(r, [hurt.id], () => ({ wheelchair: true })),
  };
};

const fog: Maker = (r) => {
  const family = (r.parties ?? [])
    .map((p) => ({ name: p.name ?? "", ids: r.guests.filter((g) => g.partyId === p.id && coming(g)).map((g) => g.id) }))
    .filter((p) => p.name && p.ids.length >= 3 && !p.ids.some((id) => id.startsWith("NIGHT")))
    .sort((a, b) => Math.abs(a.ids.length - 5) - Math.abs(b.ids.length - 5))[0];
  if (!family) return null;
  return {
    title: "Fog stops a train",
    detail: `${family.ids.length} guests from ${/family$/i.test(family.name) ? `the ${family.name}` : family.name} can't make it.`,
    request: change(r, family.ids, () => ({ rsvp: "no", locked: undefined, tableId: undefined })),
  };
};

/** In the order they happen. One that doesn't suit this wedding makes nothing, and is skipped. */
export const SURPRISES: Maker[] = [lateFamily, brokenTable, argument, ankle, fog];

/**
 * What the solver is asked after a surprise. Nothing is ever saved: dryRun says so, and asking for
 * version 1 again means a server that doesn't know dryRun refuses to save it.
 */
export function rescue(surprise: Surprise, seats: Record<string, string>): SolveRequest {
  const { seekWarmth: _, ...request } = surprise.request;
  return {
    ...request,
    mode: "incremental",
    baseVersion: 0,
    dryRun: true,
    previousAssignments: seats,
    options: { ...request.options, ...EFFORTS.quick.options },
  };
}

/** The plan as a change to what people saw before. Guests from a broken table moved; they aren't new. */
export function sinceThen(plan: Plan, seats: Record<string, string>): Plan {
  const now = Object.entries(plan.assignments);
  return {
    ...plan,
    moved: now.filter(([id, t]) => seats[id] && seats[id] !== t).map(([guestId, to]) => ({ guestId, from: seats[guestId], to })),
    newlySeated: now.filter(([id]) => !seats[id]).map(([id]) => id),
  };
}

export interface Audit {
  /** Coming, but without a chair. */
  standing: number;
  /** Rules a plan may never break, counted each time one is. */
  broken: number;
}

/** Checked here from the guest list alone, without taking the solver's word for it. */
export function audit(request: SolveRequest, seats: Record<string, string>): Audit {
  const tables = new Map(request.tables.map((t) => [t.id, t]));
  const guests = request.guests.filter(coming);
  const tableOf = (id: string) => tables.get(seats[id] ?? "");
  const taken = new Map<string, number>();
  let standing = 0;
  let broken = 0;
  for (const g of guests) {
    const t = tableOf(g.id);
    if (!t) {
      standing++;
      continue;
    }
    taken.set(t.id, (taken.get(t.id) ?? 0) + 1);
    if (g.wheelchair && !t.accessible) broken++;
    if (g.locked && g.tableId !== t.id) broken++;
    broken += (g.keepApart ?? []).filter((other) => tableOf(other) === t).length;
  }
  for (const [id, n] of taken) if (n > tables.get(id)!.capacity) broken++;
  for (const p of request.parties ?? []) {
    if (p.keepTogether && new Set(guests.filter((g) => g.partyId === p.id).map((g) => seats[g.id])).size > 1) broken++;
  }
  return { standing, broken };
}
