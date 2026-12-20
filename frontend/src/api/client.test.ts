import { describe, expect, it, vi } from "vitest";
import { ApiError, getJob, getSavedPlan, sendReplies, solveAndWait, startSolve } from "./client";
import type { SolveRequest } from "./types";

const req: SolveRequest = { eventId: "e", tables: [], guests: [] };

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("api client", () => {
  it("starts a solve and returns the job id", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respond(202, { jobId: "abc", status: "RUNNING" }));
    await expect(startSolve(req, { baseUrl: "http://api", fetchImpl })).resolves.toBe("abc");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://api/solve");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual(req);
  });

  it("surfaces the API's problem message on a 400", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respond(400, { problems: [{ message: "eventId is required" }] }));
    await expect(startSolve(req, { baseUrl: "http://api", fetchImpl })).rejects.toThrow("eventId is required");
  });

  it("throws ApiError for a missing job", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respond(404, { status: "ERROR" }));
    await expect(getJob("nope", { baseUrl: "http://api", fetchImpl })).rejects.toBeInstanceOf(ApiError);
  });

  it("sends replies, and knows when they change nothing", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(respond(202, { jobId: "j9" }))
      .mockResolvedValueOnce(respond(200, { status: "UNCHANGED" }))
      .mockResolvedValueOnce(respond(400, { problems: [{ message: "not on the guest list" }] }));
    const opts = { baseUrl: "http://api", fetchImpl };
    await expect(sendReplies("a/b", { replies: { G1: "no" } }, opts)).resolves.toBe("j9");
    expect(fetchImpl.mock.calls[0][0]).toBe("http://api/events/a%2Fb/rsvp");
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ replies: { G1: "no" } });
    await expect(sendReplies("e", { replies: { G1: "no" } }, opts)).resolves.toBeNull();
    await expect(sendReplies("e", { replies: { X: "no" } }, opts)).rejects.toThrow("not on the guest list");
  });

  it("polls until the job finishes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(respond(202, { jobId: "j1" }))
      .mockResolvedValueOnce(respond(200, { status: "RUNNING" }))
      .mockResolvedValueOnce(respond(200, { status: "RUNNING", progress: { source: "local", steps: [], searches: { total: 4, done: 1 } } }))
      .mockResolvedValueOnce(respond(200, { status: "SOLVED", version: 1 }));
    const ticks: [number, number | undefined][] = [];
    const result = await solveAndWait(
      req,
      { baseUrl: "http://api", fetchImpl, sleep: async () => {}, pollIntervalMs: 500 },
      (ms, job) => ticks.push([ms, job.progress?.searches.done]),
    );
    expect(result).toEqual({ status: "SOLVED", version: 1, jobId: "j1" });
    // Each running poll is passed on at once, with the progress it carried.
    expect(ticks).toEqual([
      [0, undefined],
      [500, 1],
    ]);
    expect(fetchImpl).toHaveBeenLastCalledWith("http://api/plan/j1");
  });

  it("gives up after the timeout", async () => {
    const fetchImpl = vi.fn().mockImplementation(async (url: string) =>
      url.endsWith("/solve") ? respond(202, { jobId: "j" }) : respond(200, { status: "RUNNING" }),
    );
    await expect(
      solveAndWait(req, { baseUrl: "http://api", fetchImpl, sleep: async () => {}, pollIntervalMs: 1000, timeoutMs: 3000 }),
    ).rejects.toThrow(/did not finish/);
  });

  it("refuses a list the API would reject for its size, without sending it", async () => {
    const fetchImpl = vi.fn();
    const huge = { ...req, guests: Array.from({ length: 2000 }, (_, i) => ({ id: `G${i}`, name: "N".repeat(150) })) };
    await expect(startSolve(huge, { baseUrl: "http://api", fetchImpl })).rejects.toThrow(/too large/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads the latest saved plan, null when the event is new", async () => {
    const body = { eventId: "demo wedding", version: 3, plan: { assignments: {} } };
    const saved = vi.fn().mockResolvedValue(respond(200, body));
    await expect(getSavedPlan("demo wedding", { baseUrl: "http://api", fetchImpl: saved })).resolves.toEqual(body);
    expect(saved).toHaveBeenCalledWith("http://api/events/demo%20wedding/plan");
    const none = vi.fn().mockResolvedValue(respond(404, { status: "ERROR" }));
    await expect(getSavedPlan("e", { baseUrl: "http://api", fetchImpl: none })).resolves.toBeNull();
    const broken = vi.fn().mockResolvedValue(respond(500, { message: "boom" }));
    await expect(getSavedPlan("e", { baseUrl: "http://api", fetchImpl: broken })).rejects.toBeInstanceOf(ApiError);
  });
});
