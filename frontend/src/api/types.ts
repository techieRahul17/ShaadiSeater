// Mirrors contract/*.schema.json (contract v1.0). Change only with the whole team.

export type Rsvp = "yes" | "pending" | "no";
export type Meal = "veg" | "jain" | "nonveg";
export type Mode = "full" | "incremental";
export type JobStatus = "RUNNING" | "SOLVED" | "INVALID" | "INFEASIBLE" | "CONFLICT" | "FAILED";

export interface Table {
  id: string;
  name?: string;
  capacity: number;
  warmth?: number;
  accessible?: boolean;
  zone?: string;
  x?: number | null;
  y?: number | null;
}

export interface Party {
  id: string;
  name?: string;
  keepTogether?: boolean;
  members?: string[];
}

export interface Guest {
  id: string;
  name?: string;
  partyId?: string | null;
  elderly?: boolean;
  wheelchair?: boolean;
  warmthPriority?: boolean;
  keepApart?: string[];
  rsvp?: Rsvp;
  locked?: boolean;
  tableId?: string | null;
  /** For the caterers. Never affects the seating. */
  meal?: Meal | null;
  /** They answered for themselves, through their own link. */
  replied?: boolean;
}

export interface SolveOptions {
  tries?: number;
  seed?: number;
  iterations?: number;
  timeBudgetMs?: number;
  maxChurn?: number;
}

export interface SolveRequest {
  contractVersion?: "1.0";
  eventId: string;
  mode?: Mode;
  baseVersion?: number;
  tables: Table[];
  parties?: Party[];
  guests: Guest[];
  previousAssignments?: Record<string, string> | null;
  options?: SolveOptions;
  /** Incremental only: seated guests a warm seat was just asked for. */
  seekWarmth?: string[];
  /** Solve and return the plan, but save nothing. */
  dryRun?: boolean;
}

export interface Problem {
  code: string;
  message: string;
  severity: "error" | "warning";
  guestIds?: string[];
  tableIds?: string[];
  partyIds?: string[];
}

export interface PlanTable {
  tableId: string;
  guestIds: string[];
  occupied: number;
  capacity: number;
  warmth: number;
  accessible: boolean;
  zone: string;
}

export interface Plan {
  eventId: string;
  mode: Mode;
  version: number;
  createdAt?: number;
  assignments: Record<string, string>;
  tables: PlanTable[];
  moved: { guestId: string; from: string; to: string }[];
  newlySeated: string[];
  removed: string[];
  stats: {
    cost: number;
    breakdown: { warmth: number; split: number; balance: number; churn: number };
    seated: number;
    seats: number;
    churn: number;
    tries?: number;
    bestSeed?: number | null;
    iterations?: number;
  };
}

export type StepId = "validate" | "feasibility" | "seed" | "refine" | "verify";
export type StepState = "waiting" | "running" | "done" | "stopped" | "skipped" | "failed";

/** How far the solve workflow has got. Optional: older servers don't send it. */
export interface Progress {
  source: "step-functions" | "local";
  steps: { id: StepId; state: StepState; ms?: number }[];
  searches: { total: number; done: number };
}

/** What a finished run cost on AWS, estimated by the server. Optional: older servers don't send it. */
export interface RunCost {
  usd: number;
  region: string;
  items: { service: "step-functions" | "lambda" | "api-gateway" | "dynamodb"; quantity: number; gbSeconds?: number; usd: number }[];
}

export interface JobResult {
  jobId?: string;
  status: JobStatus;
  eventId?: string | null;
  version?: number;
  plan?: Plan;
  problems?: Problem[];
  warnings?: Problem[];
  progress?: Progress;
  cost?: RunCost;
}

export type AssistantAction =
  | { type: "seat"; guestIds: string[]; tableId: string }
  | { type: "unpin"; guestIds: string[] }
  | { type: "keep_apart"; guestIds: string[]; otherIds: string[]; on: boolean }
  | { type: "keep_family_together"; partyId: string; on: boolean }
  | { type: "need"; guestIds: string[]; need: "warm" | "wheelchair"; on: boolean }
  | { type: "attendance"; guestIds: string[]; coming: boolean }
  /** `partyId` is set on this page, when several families share the name. */
  | { type: "add_guests"; family: string; names: string[]; partyId?: string };

export interface AssistantQuestion {
  message: string;
  history: { role: "user" | "assistant"; text: string }[];
  tables: Table[];
  parties: Party[];
  guests: { id: string; name: string; rsvp: Rsvp; partyId?: string; tableId?: string; needs?: string[]; apartFrom?: string[] }[];
}

/** Something to do, or something to say. Never both. */
export interface AssistantAnswer {
  reply: string;
  actions: AssistantAction[];
  show: { tableId: string; guestId?: string } | null;
  /** "basic" when Bedrock couldn't be reached and the simple reader answered. */
  engine: "bedrock" | "basic";
  model?: string;
  tried?: { model: string; error: string }[];
}
