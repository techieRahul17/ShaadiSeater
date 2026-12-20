import { type ClientOptions, type SavedPlan, apiBaseUrl, getSavedPlan, solveAndWait } from "../api/client";
import type { Guest, JobResult, Plan, Progress, SolveRequest } from "../api/types";
import { type StoredEvent, demoWedding, getEvent, nameFromId, requestOf, saveEvent, withRules } from "./events";
import { recordRun } from "./runs";

export interface LoadedPlan {
  /** What the solver was given for this plan. */
  request: SolveRequest;
  plan: Plan;
  seconds?: number;
  /** The same guest list planned from scratch, only to compare with. Never saved. */
  scratch?: { plan: Plan; seconds: number };
}

// Plans already on this page, so moving between the plan and the print view doesn't load them again.
const loaded = new Map<string, LoadedPlan>();

export const loadedPlan = (eventId: string) => loaded.get(eventId);
export const forgetPlan = (eventId: string) => loaded.delete(eventId);

export const options = (): ClientOptions => ({ baseUrl: apiBaseUrl() });

const listOnly = (eventId: string, { tables, parties, guests }: SolveRequest): SolveRequest => ({ eventId, tables, parties, guests });

const nameOf = (g: Guest) => (g.name ?? "").trim();

/** The planner's list with what guests have answered since. The same object comes back if nobody has. */
export function withReplies(own: SolveRequest, saved: SolveRequest | undefined): SolveRequest {
  // Ids are numbered per upload, so a name has to match too before an answer is taken over.
  const answered = new Map((saved?.guests ?? []).filter((g) => g.replied).map((g) => [g.id, g]));
  let changed = false;
  const guests = own.guests.map((g) => {
    const said = answered.get(g.id);
    if (!said || nameOf(said) !== nameOf(g) || (g.replied && g.rsvp === said.rsvp && (!said.meal || g.meal === said.meal))) return g;
    changed = true;
    return { ...g, rsvp: said.rsvp, replied: true, ...(said.meal ? { meal: said.meal } : {}) };
  });
  return changed ? { ...own, guests } : own;
}

const sameGuests = (a: SolveRequest, b: SolveRequest | undefined) => {
  if (!b || a.guests.length !== b.guests.length || a.tables.length !== b.tables.length) return false;
  const names = new Map(b.guests.map((g) => [g.id, nameOf(g)]));
  return a.guests.every((g) => names.get(g.id) === nameOf(g));
};

/** Make a plan from the API the one people see here. */
function adopt(eventId: string, saved: SavedPlan): LoadedPlan | null {
  const event = getEvent(eventId);
  // The same version this browser saved, or the same guests with new answers: its own copy of the list is the
  // right one, because it still has what the event's rules leave out.
  const current = !!event && event.saved?.version === saved.version;
  const own = event && (current || sameGuests(requestOf(event), saved.request)) ? withReplies(requestOf(event), saved.request) : undefined;
  const base = own ? withRules(own, eventId, event?.rules) : saved.request;
  if (!base) return null;
  const result: LoadedPlan = {
    request: base,
    plan: { ...saved.plan, version: saved.version },
    seconds: current ? event.saved?.seconds : undefined,
  };
  loaded.set(eventId, result);
  if (!current) {
    const info = event ?? { id: eventId, name: nameFromId(eventId), type: "Wedding", date: "", time: "", venue: "", city: "" };
    const list = own ?? base;
    saveEvent({
      ...info,
      request: list === demoWedding ? undefined : listOnly(eventId, list),
      saved: { version: saved.version, seated: saved.plan.stats.seated, at: saved.createdAt ? saved.createdAt * 1000 : Date.now() },
    });
  }
  return result;
}

/** Look for a newer version, such as one made by a guest's reply. Null if there is none. */
export async function refreshPlan(eventId: string): Promise<{ before: LoadedPlan; after: LoadedPlan } | null> {
  const before = loaded.get(eventId);
  if (!before) return null;
  const saved = await getSavedPlan(eventId, options());
  // Something else may have replaced the plan while this was loading.
  if (!saved || saved.version <= before.plan.version || loaded.get(eventId) !== before) return null;
  const after = adopt(eventId, saved);
  return after && { before, after };
}

/**
 * Load an event's saved plan from the API.
 * Works for an event this browser has never seen, too: the API keeps the guest list with the plan.
 */
export async function restorePlan(eventId: string): Promise<LoadedPlan | null> {
  const known = loaded.get(eventId);
  if (known) return known;
  const event = getEvent(eventId);
  if (event && !event.saved) return null;
  const saved = await getSavedPlan(eventId, options());
  if (!saved) {
    if (event) saveEvent({ ...event, saved: undefined });
    return null;
  }
  return adopt(eventId, saved);
}

export interface Attempt {
  request: SolveRequest;
  result: JobResult;
}

/**
 * Seat a guest list. Only a solved plan replaces the one people can see.
 * "latest" plans from scratch on top of whatever was saved last, with every answer guests have given.
 */
export async function seat(
  event: StoredEvent,
  list: SolveRequest,
  build: "latest" | ((clean: SolveRequest) => SolveRequest),
  onProgress?: (progress: Progress) => void,
): Promise<Attempt> {
  const started = performance.now();
  let request: SolveRequest;
  if (build === "latest") {
    const saved = await getSavedPlan(event.id, options());
    list = withReplies(list, saved?.request);
    request = { ...withRules(list, event.id, event.rules), baseVersion: saved?.version ?? 0 };
  } else {
    request = build(withRules(list, event.id, event.rules));
  }
  const result = await solveAndWait(request, options(), (_ms, job) => job.progress && onProgress?.(job.progress));
  if (result.progress) onProgress?.(result.progress);
  const seconds = (performance.now() - started) / 1000;
  const guests = request.guests.filter((g) => g.rsvp !== "no").length;
  recordRun({ event: event.name, what: request.mode === "incremental" ? "Late change" : "Seat everyone", guests, seconds }, result);
  if (result.status === "SOLVED" && result.plan) {
    loaded.set(event.id, { request, plan: result.plan, seconds });
    saveEvent({
      ...(getEvent(event.id) ?? event),
      request: list === demoWedding ? undefined : listOnly(event.id, list),
      saved: { version: result.plan.version, seated: result.plan.stats.seated, at: Date.now(), seconds },
      blocked: undefined,
    });
  }
  return { request, result };
}

/**
 * Plan the same guest list from scratch, to see how many people a repair spared.
 * Asking for version 1 again means even a server that doesn't know ``dryRun`` refuses to save it.
 */
export async function planFromScratch(current: LoadedPlan): Promise<void> {
  const started = performance.now();
  const { previousAssignments: _, ...list } = current.request;
  const result = await solveAndWait({ ...list, mode: "full", baseVersion: 0, dryRun: true }, options());
  const seconds = (performance.now() - started) / 1000;
  const event = getEvent(list.eventId)?.name ?? nameFromId(list.eventId);
  recordRun({ event, what: "Comparison", guests: Object.keys(current.plan.assignments).length, seconds }, result);
  if (result.status !== "SOLVED" || !result.plan) {
    throw new Error(
      result.status === "CONFLICT"
        ? "The seating service needs an update before it can compare plans. Your plan hasn't changed."
        : "No plan from scratch came back. Your plan hasn't changed. Try again.",
    );
  }
  current.scratch = { plan: result.plan, seconds };
}

/** Solve a changed list without saving it, with the event's own settings, so using the fix gives this very plan. */
export async function testFix(event: string, request: SolveRequest): Promise<JobResult> {
  const started = performance.now();
  const result = await solveAndWait({ ...request, baseVersion: 0, dryRun: true }, options());
  const guests = request.guests.filter((g) => g.rsvp !== "no").length;
  recordRun({ event, what: "Testing a fix", guests, seconds: (performance.now() - started) / 1000 }, result);
  return result;
}

export function errorText(e: unknown): string {
  // fetch() rejects with a TypeError when the server can't be reached at all.
  if (e instanceof TypeError) return "The seating service isn't answering. Check your connection, then try again.";
  return e instanceof Error ? e.message : String(e);
}
