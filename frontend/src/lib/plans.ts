import { apiBaseUrl, getSavedPlan, solveAndWait } from "../api/client";
import type { JobResult, Plan, Progress, RunCost, SolveRequest } from "../api/types";
import { type StoredEvent, demoWedding, getEvent, nameFromId, requestOf, saveEvent, withRules } from "./events";

export interface LoadedPlan {
  /** What the solver was given for this plan. */
  request: SolveRequest;
  plan: Plan;
  seconds?: number;
  cost?: RunCost;
  /** Solved by the local server, not on AWS. */
  local?: boolean;
  /** The same guest list planned from scratch, only to compare with. Never saved. */
  scratch?: { plan: Plan; seconds: number };
}

// Plans already on this page, so moving between the plan and the print view doesn't load them again.
const loaded = new Map<string, LoadedPlan>();

export const loadedPlan = (eventId: string) => loaded.get(eventId);
export const forgetPlan = (eventId: string) => loaded.delete(eventId);

const options = () => ({ baseUrl: apiBaseUrl() });

const listOnly = (eventId: string, { tables, parties, guests }: SolveRequest): SolveRequest => ({ eventId, tables, parties, guests });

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
  // The same version this browser saved: its own copy of the guest list is the right one.
  const current = !!event && event.saved?.version === saved.version;
  const base = current ? withRules(requestOf(event), eventId, event.rules) : saved.request;
  if (!base) return null;
  const result: LoadedPlan = {
    request: base,
    plan: { ...saved.plan, version: saved.version },
    ...(current && { seconds: event.saved?.seconds, cost: event.saved?.cost, local: event.saved?.local }),
  };
  loaded.set(eventId, result);
  if (!current) {
    const info = event ?? { id: eventId, name: nameFromId(eventId), type: "Wedding", date: "", time: "", venue: "", city: "" };
    saveEvent({
      ...info,
      request: listOnly(eventId, base),
      saved: { version: saved.version, seated: saved.plan.stats.seated, at: saved.createdAt ? saved.createdAt * 1000 : Date.now() },
    });
  }
  return result;
}

export interface Attempt {
  request: SolveRequest;
  result: JobResult;
}

/** Seat a guest list. Only a solved plan replaces the one people can see. */
export async function seat(
  event: StoredEvent,
  list: SolveRequest,
  build: (clean: SolveRequest) => SolveRequest | Promise<SolveRequest>,
  onProgress?: (progress: Progress) => void,
): Promise<Attempt> {
  const started = performance.now();
  const request = await build(withRules(list, event.id, event.rules));
  const result = await solveAndWait(request, options(), (_ms, job) => job.progress && onProgress?.(job.progress));
  if (result.progress) onProgress?.(result.progress);
  if (result.status === "SOLVED" && result.plan) {
    const seconds = (performance.now() - started) / 1000;
    const { cost } = result;
    const local = result.progress?.source === "local";
    loaded.set(event.id, { request, plan: result.plan, seconds, cost, local });
    saveEvent({
      ...(getEvent(event.id) ?? event),
      request: list === demoWedding ? undefined : listOnly(event.id, list),
      saved: { version: result.plan.version, seated: result.plan.stats.seated, at: Date.now(), seconds, cost, local },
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
  if (result.status !== "SOLVED" || !result.plan) {
    throw new Error(
      result.status === "CONFLICT"
        ? "The seating service needs an update before it can compare plans. Your plan hasn't changed."
        : "No plan from scratch came back. Your plan hasn't changed. Try again.",
    );
  }
  current.scratch = { plan: result.plan, seconds: (performance.now() - started) / 1000 };
}

export async function latestVersion(eventId: string): Promise<number> {
  return (await getSavedPlan(eventId, options()))?.version ?? 0;
}

export function errorText(e: unknown): string {
  // fetch() rejects with a TypeError when the server can't be reached at all.
  if (e instanceof TypeError) return "The seating service isn't answering. Check your connection, then try again.";
  return e instanceof Error ? e.message : String(e);
}
