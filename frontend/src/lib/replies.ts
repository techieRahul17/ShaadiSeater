import { ApiError, sendReplies, waitForJob } from "../api/client";
import type { Guest, Meal } from "../api/types";
import { type LoadedPlan, options } from "./plans";
import { guestName } from "./plan";

export type Reply = "yes" | "no";

/** What a guest has answered so far. A "no" counts only if they said it: the planner's rules can also leave someone out. */
export const replyOf = (g: Guest): Reply | undefined => (g.rsvp === "yes" ? "yes" : g.rsvp === "no" && g.replied ? "no" : undefined);

const MAX_TRIES = 10;

/**
 * Send one family's answers and wait until the seating has been updated.
 * When somebody else saves in the same second, the server works from their plan on the next try.
 */
export async function reply(eventId: string, replies: Record<string, Reply>, meals: Record<string, Meal> = {}): Promise<void> {
  const opts = options();
  for (let attempt = 1; ; attempt++) {
    const jobId = await sendReplies(eventId, { replies, ...(Object.keys(meals).length ? { meals } : {}) }, opts);
    if (!jobId) return; // Already answered the same way.
    const { status } = await waitForJob(jobId, opts);
    if (status === "SOLVED") return;
    if (status === "INFEASIBLE") throw new ApiError("There are no free seats left for everyone who is coming. Please speak to the hosts.", 409);
    if (status !== "CONFLICT" || attempt === MAX_TRIES) throw new ApiError("Your reply couldn't be saved. Please try again.", 503);
    await (opts.sleep ?? pause)(200 + Math.random() * 600 * attempt);
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface NewReplies {
  said: { name: string; coming: boolean }[];
  moved: number;
  version: number;
}

/** Who answered between two versions of a plan. */
export function newReplies(before: LoadedPlan, after: LoadedPlan): NewReplies | null {
  const old = new Map(before.request.guests.map((g) => [g.id, g]));
  const parties = new Map((after.request.parties ?? []).map((p) => [p.id, p]));
  const said = after.request.guests
    .filter((g) => g.replied && (!old.get(g.id)?.replied || old.get(g.id)?.rsvp !== g.rsvp))
    .map((g) => ({ name: guestName(g, parties), coming: g.rsvp === "yes" }));
  if (!said.length) return null;
  // Several replies can arrive between two looks, so compare the seats instead of trusting the last version's list.
  const moved = Object.entries(before.plan.assignments).filter(([id, t]) => after.plan.assignments[id] && after.plan.assignments[id] !== t).length;
  return { said, moved, version: after.plan.version };
}
