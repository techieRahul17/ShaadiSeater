import { useSyncExternalStore } from "react";
import type { Guest, Party, SolveOptions, SolveRequest } from "../api/types";
import type { HallPlan } from "./hall";
import impossibleSeed from "../../../data/seed/impossible.json";
import lateFamilySeed from "../../../data/seed/late_family.json";
import weddingSeed from "../../../data/seed/wedding_400.json";

export const demoWedding = weddingSeed as SolveRequest;
export const impossibleWedding = impossibleSeed as SolveRequest;
export const lateFamily = lateFamilySeed as { guests: Guest[]; parties: Party[] };

export const EVENT_TYPES = ["Wedding", "Sangeet or mehndi", "Reception", "Other"] as const;

export type Effort = "quick" | "balanced" | "thorough";

/** The API caps tries at 8 and iterations at 200,000. */
export const EFFORTS: Record<Effort, { label: string; detail: string; options: SolveOptions }> = {
  quick: {
    label: "Quick",
    detail: "2 searches. Good for trying ideas.",
    options: { tries: 2, iterations: 15_000, timeBudgetMs: 3_000 },
  },
  balanced: {
    label: "Balanced",
    detail: "4 searches at the same time. Recommended.",
    options: { tries: 4, iterations: 60_000, timeBudgetMs: 8_000 },
  },
  thorough: {
    label: "Thorough",
    detail: "8 longer searches. For the final plan.",
    options: { tries: 8, iterations: 200_000, timeBudgetMs: 20_000 },
  },
};

export interface Rules {
  /** Try to seat elders and anyone who asked at warm tables. */
  warmSeats: boolean;
  /** Keep a chair for guests who haven't replied. */
  holdPending: boolean;
  effort: Effort;
}

export const DEFAULT_RULES: Rules = { warmSeats: true, holdPending: true, effort: "balanced" };

export interface EventInfo {
  name: string;
  type: string;
  date: string;
  time: string;
  venue: string;
  city: string;
}

export interface StoredEvent extends EventInfo {
  id: string;
  /** The built-in demo, which also offers the late family and the impossible list. */
  sample?: boolean;
  /** Tables, guests and families. The untouched demo leaves this out and uses the seed data. */
  request?: SolveRequest;
  hall?: HallPlan;
  rules?: Rules;
  /** The last plan saved by the API. */
  saved?: { version: number; seated: number; at: number; seconds?: number };
  /** Why the last attempt failed, when there is no plan to show. */
  blocked?: string;
}

const STORAGE_KEY = "shaadi-seating.events.v1";
let events: StoredEvent[] | null = null;
const listeners = new Set<() => void>();

/** The API has no sign-in, so a random part keeps one browser's events apart from everyone else's. */
export function newEventId(name: string): string {
  const slug = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-$/, "");
  const random = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => (b % 36).toString(36)).join("");
  return `${slug || "event"}-${random}`;
}

/** A readable name for an event opened from a link, which only carries its id. */
export function nameFromId(id: string): string {
  const words = id.replace(/-[a-z0-9]{10}$/, "").replace(/-/g, " ").trim() || "Shared event";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function newDemo(): StoredEvent {
  return {
    id: newEventId("Demo wedding"),
    sample: true,
    name: "Demo wedding",
    type: "Wedding",
    date: "2027-02-14",
    time: "19:00",
    venue: "Banquet hall",
    city: "Mumbai",
  };
}

function write(next: StoredEvent[]) {
  events = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage is blocked or full. The events still work until the page is closed.
  }
  for (const l of listeners) l();
}

export function allEvents(): StoredEvent[] {
  if (events) return events;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (Array.isArray(stored) && stored.length) return (events = stored as StoredEvent[]);
  } catch {
    // Unreadable storage: start again with the demo.
  }
  write([newDemo()]);
  return events!;
}

export const getEvent = (id: string) => allEvents().find((e) => e.id === id);

export function saveEvent(event: StoredEvent) {
  const list = allEvents();
  write(list.some((e) => e.id === event.id) ? list.map((e) => (e.id === event.id ? event : e)) : [...list, event]);
}

export function removeEvent(id: string) {
  write(allEvents().filter((e) => e.id !== id));
}

/** Put the demo back to its first guest list, under a new id so its old plans don't come back. */
export function resetDemo(id: string): StoredEvent {
  const fresh = newDemo();
  write(allEvents().map((e) => (e.id === id ? fresh : e)));
  return fresh;
}

/** Forget what is in memory. Only tests need this. */
export function forgetEvents() {
  events = null;
}

function subscribe(listener: () => void) {
  // Another tab changed the list.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    events = null;
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const useEvents = () => useSyncExternalStore(subscribe, allEvents);

export const requestOf = (event: StoredEvent): SolveRequest => event.request ?? demoWedding;

/** The guest list as the solver should see it: the event's rules applied, nothing else changed. */
export function withRules(request: SolveRequest, eventId: string, rules: Rules = DEFAULT_RULES): SolveRequest {
  const tables = new Set(request.tables.map((t) => t.id));
  const guests = request.guests.map((g) => ({
    ...g,
    // Their table may have been taken out of the hall since they were pinned to it.
    ...(g.locked && !tables.has(g.tableId ?? "") ? { locked: undefined, tableId: undefined } : {}),
    ...(rules.warmSeats ? {} : { elderly: false, warmthPriority: false }),
    ...(!rules.holdPending && (g.rsvp ?? "pending") === "pending" ? { rsvp: "no" as const } : {}),
  }));
  return {
    contractVersion: "1.0",
    eventId,
    mode: "full",
    baseVersion: 0,
    tables: request.tables,
    parties: request.parties,
    guests,
    options: { seed: 42, maxChurn: 12, ...EFFORTS[rules.effort].options },
  };
}

export function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  if (!date || Number.isNaN(d.getTime())) return "No date yet";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(",", "");
}

export const placeOf = (e: Pick<EventInfo, "venue" | "city">) => [e.venue, e.city].filter(Boolean).join(", ") || "No venue yet";
