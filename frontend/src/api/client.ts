import type { AssistantAnswer, AssistantQuestion, JobResult, Meal, Plan, SolveRequest } from "./types";

export interface ClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The API refuses bodies over 250 KB. */
const MAX_REQUEST_BYTES = 250_000;

export const DEFAULT_API_URL = "http://localhost:8787";

export function apiBaseUrl(): string {
  const fromEnv = import.meta.env?.VITE_API_URL as string | undefined;
  return (fromEnv || DEFAULT_API_URL).replace(/\/+$/, "");
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

/** POST /solve -> job id. */
export async function startSolve(request: SolveRequest, opts: ClientOptions): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const payload = JSON.stringify(request);
  if (new Blob([payload]).size > MAX_REQUEST_BYTES) {
    throw new ApiError("This guest list is too large to send. Shorten the family names, or split it into two events.", 413);
  }
  const res = await f(`${opts.baseUrl}/solve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
  });
  const body = (await readJson(res)) as { jobId?: string; problems?: { message: string }[] } | null;
  if (res.status !== 202 || !body?.jobId) {
    throw new ApiError(body?.problems?.[0]?.message ?? `Solve request failed (${res.status})`, res.status, body);
  }
  return body.jobId;
}

/** GET /plan/{jobId}. */
export async function getJob(jobId: string, opts: ClientOptions): Promise<JobResult> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${opts.baseUrl}/plan/${jobId}`);
  const body = (await readJson(res)) as JobResult | null;
  if (!res.ok || !body) {
    throw new ApiError(`Could not read job ${jobId} (${res.status})`, res.status, body);
  }
  return body;
}

export interface SavedPlan {
  version: number;
  createdAt?: number;
  plan: Plan;
  request?: SolveRequest;
}

/** GET /events/{eventId}/plan -> the latest saved plan, or null if the event has none yet. */
export async function getSavedPlan(eventId: string, opts: ClientOptions): Promise<SavedPlan | null> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${opts.baseUrl}/events/${encodeURIComponent(eventId)}/plan`);
  if (res.status === 404) return null;
  const body = (await readJson(res)) as SavedPlan | null;
  if (!res.ok || typeof body?.version !== "number" || !body.plan) {
    throw new ApiError(`The saved plan could not be read (${res.status}).`, res.status, body);
  }
  return body;
}

/** POST /events/{eventId}/rsvp -> job id, or null when these answers change nothing. */
export async function sendReplies(
  eventId: string,
  answers: { replies: Record<string, "yes" | "no">; meals?: Record<string, Meal> },
  opts: ClientOptions,
): Promise<string | null> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${opts.baseUrl}/events/${encodeURIComponent(eventId)}/rsvp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(answers),
  });
  const body = (await readJson(res)) as { jobId?: string; problems?: { message: string }[] } | null;
  if (res.status === 200) return null;
  if (res.status !== 202 || !body?.jobId) {
    throw new ApiError(body?.problems?.[0]?.message ?? `The reply could not be sent (${res.status}).`, res.status, body);
  }
  return body.jobId;
}

/** POST /assistant -> what the planner meant. Changes nothing. */
export async function askAssistant(question: AssistantQuestion, opts: ClientOptions): Promise<AssistantAnswer> {
  const f = opts.fetchImpl ?? fetch;
  const payload = JSON.stringify(question);
  if (new Blob([payload]).size > MAX_REQUEST_BYTES) throw new ApiError("This guest list is too large for the assistant.", 413);
  const res = await f(`${opts.baseUrl}/assistant`, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload });
  const body = (await readJson(res)) as (AssistantAnswer & { problems?: { message: string }[] }) | null;
  if (!res.ok || !Array.isArray(body?.actions)) {
    const why = res.status === 429 ? "Too many questions at once. Wait a moment, then try again." : body?.problems?.[0]?.message;
    throw new ApiError(why ?? `The assistant couldn't answer (${res.status}). Try again.`, res.status, body);
  }
  return body;
}

/** Start a solve and poll until it finishes. ``onTick`` gets the elapsed ms and the job on every poll. */
export async function solveAndWait(
  request: SolveRequest,
  opts: ClientOptions,
  onTick?: (elapsedMs: number, job: JobResult) => void,
): Promise<JobResult> {
  return waitForJob(await startSolve(request, opts), opts, onTick);
}

export async function waitForJob(
  jobId: string,
  opts: ClientOptions,
  onTick?: (elapsedMs: number, job: JobResult) => void,
): Promise<JobResult> {
  const sleep = opts.sleep ?? realSleep;
  const interval = opts.pollIntervalMs ?? 700;
  const timeout = opts.timeoutMs ?? 60_000;
  let elapsed = 0;
  for (;;) {
    const job = await getJob(jobId, opts);
    if (job.status !== "RUNNING") return { ...job, jobId };
    onTick?.(elapsed, job);
    if (elapsed >= timeout) throw new ApiError(`Solve did not finish within ${timeout / 1000}s`, 504);
    await sleep(interval);
    elapsed += interval;
  }
}
