import { describe, expect, it, vi } from "vitest";
import { ApiError, getJob, solveAndWait, startSolve } from "./client";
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

  it("polls until the job finishes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(respond(202, { jobId: "j1" }))
      .mockResolvedValueOnce(respond(200, { status: "RUNNING" }))
      .mockResolvedValueOnce(respond(200, { status: "RUNNING" }))
      .mockResolvedValueOnce(respond(200, { status: "SOLVED", version: 1 }));
    const ticks: number[] = [];
    const result = await solveAndWait(
      req,
      { baseUrl: "http://api", fetchImpl, sleep: async () => {}, pollIntervalMs: 500 },
      (ms) => ticks.push(ms),
    );
    expect(result).toEqual({ status: "SOLVED", version: 1, jobId: "j1" });
    expect(ticks).toEqual([500, 1000]);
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
});
