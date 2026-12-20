import { afterEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import type { Plan, SolveRequest } from "../api/types";
import { withReplies } from "./plans";
import { newReplies, reply, replyOf } from "./replies";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const list: SolveRequest = {
  eventId: "e",
  tables: [],
  guests: [
    { id: "A", name: "Asha", rsvp: "pending", elderly: true },
    { id: "B", name: "Bina", rsvp: "yes" },
  ],
};

describe("sending a reply", () => {
  it("tries again when somebody else saved first", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(client, "sendReplies").mockResolvedValue("job");
    vi.spyOn(client, "waitForJob").mockResolvedValueOnce({ status: "CONFLICT" }).mockResolvedValueOnce({ status: "SOLVED" });
    const done = reply("e", { A: "no" });
    await vi.runAllTimersAsync();
    await done;
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("has nothing to wait for when the answer was already given", async () => {
    vi.spyOn(client, "sendReplies").mockResolvedValue(null);
    const wait = vi.spyOn(client, "waitForJob");
    await reply("e", { A: "yes" });
    expect(wait).not.toHaveBeenCalled();
  });

  it("says so when the hall is full", async () => {
    vi.spyOn(client, "sendReplies").mockResolvedValue("job");
    vi.spyOn(client, "waitForJob").mockResolvedValue({ status: "INFEASIBLE" });
    await expect(reply("e", { A: "yes" })).rejects.toThrow(/no free seats/);
  });
});

describe("replies reaching the planner", () => {
  it("takes over the answer and nothing else", () => {
    const saved = { ...list, guests: [{ id: "A", name: "Asha", rsvp: "no" as const, replied: true, elderly: false }, list.guests[1]] };
    const merged = withReplies(list, saved);
    expect(merged.guests[0]).toEqual({ id: "A", name: "Asha", rsvp: "no", replied: true, elderly: true });
    expect(merged.guests[1]).toBe(list.guests[1]);
    expect(withReplies(merged, saved)).toBe(merged);
    expect(withReplies(list, undefined)).toBe(list);
  });

  it("takes over a meal, and a later change of mind about it", () => {
    const said = (meal: "veg" | "jain") => ({ ...list, guests: [{ id: "A", name: "Asha", rsvp: "yes" as const, replied: true, meal }] });
    const first = withReplies(list, said("veg"));
    expect(first.guests[0]).toMatchObject({ rsvp: "yes", meal: "veg" });
    expect(withReplies(first, said("jain")).guests[0].meal).toBe("jain");
    expect(withReplies(first, said("veg"))).toBe(first);
  });

  it("ignores an answer whose id now belongs to someone else", () => {
    expect(withReplies(list, { ...list, guests: [{ id: "A", name: "Arun", rsvp: "no", replied: true }] })).toBe(list);
  });

  it("only treats a no as an answer when the guest gave it", () => {
    expect(replyOf({ id: "A", rsvp: "no" })).toBeUndefined();
    expect(replyOf({ id: "A", rsvp: "no", replied: true })).toBe("no");
    expect(replyOf({ id: "A", rsvp: "yes" })).toBe("yes");
    expect(replyOf({ id: "A" })).toBeUndefined();
  });

  it("reports who answered, and who else had to move", () => {
    const at = (assignments: Record<string, string>, version: number) => ({ assignments, version }) as unknown as Plan;
    const before = { request: list, plan: at({ A: "T1", B: "T1" }, 1) };
    const after = {
      request: { ...list, guests: [{ ...list.guests[0], rsvp: "no" as const, replied: true }, list.guests[1]] },
      plan: at({ B: "T1" }, 3),
    };
    expect(newReplies(before, after)).toEqual({ said: [{ name: "Asha", coming: false }], moved: 0, version: 3 });
    expect(newReplies(after, after)).toBeNull();
    expect(newReplies(before, { ...after, plan: at({ B: "T2" }, 3) })!.moved).toBe(1);
  });
});
