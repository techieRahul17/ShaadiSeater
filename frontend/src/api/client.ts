import type { JobResult, SolveRequest } from "./types";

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
  const res = await f(`${opts.baseUrl}/solve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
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

/** GET /events/{eventId}/plan -> the latest saved version, or 0 if the event has no plan yet. */
export async function getLatestVersion(eventId: string, opts: ClientOptions): Promise<number> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${opts.baseUrl}/events/${encodeURIComponent(eventId)}/plan`);
  if (res.status === 404) return 0;
  const body = (await readJson(res)) as { version?: unknown } | null;
  if (!res.ok || typeof body?.version !== "number") {
    throw new ApiError(`Could not read the saved plan for ${eventId} (${res.status})`, res.status, body);
  }
  return body.version;
}

/** Start a solve and poll until it finishes. ``onTick`` gets the elapsed ms on every poll. */
export async function solveAndWait(
  request: SolveRequest,
  opts: ClientOptions,
  onTick?: (elapsedMs: number) => void,
): Promise<JobResult> {
  const sleep = opts.sleep ?? realSleep;
  const interval = opts.pollIntervalMs ?? 700;
  const timeout = opts.timeoutMs ?? 60_000;
  const jobId = await startSolve(request, opts);
  let elapsed = 0;
  for (;;) {
    const job = await getJob(jobId, opts);
    if (job.status !== "RUNNING") return { ...job, jobId };
    if (elapsed >= timeout) throw new ApiError(`Solve did not finish within ${timeout / 1000}s`, 504);
    await sleep(interval);
    elapsed += interval;
    onTick?.(elapsed);
  }
}
