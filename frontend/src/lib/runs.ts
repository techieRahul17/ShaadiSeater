import type { JobResult, RunCost } from "../api/types";

/** One run started from this browser, for the admin page. Planners and guests never see this. */
export interface Run {
  at: number;
  event: string;
  what: "Seat everyone" | "Late change" | "Comparison" | "Wedding night test";
  outcome: string;
  guests: number;
  seconds: number;
  cost: RunCost;
  /** Solved by the local server, not on AWS. */
  local: boolean;
}

const STORAGE_KEY = "shaadi-seating.runs.v1";
const KEEP = 200;

export function allRuns(): Run[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? (stored as Run[]) : [];
  } catch {
    return [];
  }
}

const OUTCOMES: Record<string, string> = { SOLVED: "Seated", INFEASIBLE: "Refused", INVALID: "Refused", CONFLICT: "Out of date" };

export function recordRun(run: Omit<Run, "at" | "cost" | "local" | "outcome">, result: JobResult) {
  if (!result.cost) return;
  const next: Run = {
    ...run,
    at: Date.now(),
    outcome: OUTCOMES[result.status] ?? "Failed",
    cost: result.cost,
    local: result.progress?.source === "local",
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([next, ...allRuns()].slice(0, KEEP)));
  } catch {
    // Storage is blocked or full. The plan matters more than the log.
  }
}
