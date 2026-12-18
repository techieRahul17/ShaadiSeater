import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import type { Plan } from "./api/types";

const plan = (extra: Partial<Plan> = {}): Plan => ({
  eventId: "demo-wedding",
  mode: "full",
  version: 1,
  assignments: { G0001: "T33" },
  tables: [],
  moved: [],
  newlySeated: [],
  removed: [],
  stats: { cost: 0, breakdown: { warmth: 0, split: 0, balance: 0, churn: 0 }, seated: 388, seats: 432, churn: 0 },
  ...extra,
});

const heading = (name: string) => screen.findByRole("heading", { name });

afterEach(() => vi.restoreAllMocks());

describe("App", () => {
  it("seats everyone from the latest saved version, then adds the late family", async () => {
    vi.spyOn(client, "getLatestVersion").mockResolvedValue(4);
    const solve = vi.spyOn(client, "solveAndWait").mockResolvedValueOnce({ status: "SOLVED", plan: plan({ version: 5 }) });
    render(<App />);
    expect(await heading("388 guests, no seats yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a late family of six" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Seat everyone" }));
    expect(await heading("Everyone has a seat")).toBeInTheDocument();
    expect(solve.mock.calls[0][0].baseVersion).toBe(4);

    solve.mockResolvedValueOnce({
      status: "SOLVED",
      plan: plan({
        mode: "incremental",
        version: 6,
        moved: [{ guestId: "G0001", from: "T33", to: "T34" }],
        newlySeated: ["G9001", "G9002"],
        stats: { ...plan().stats, seated: 390, churn: 1 },
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Add a late family of six" }));
    expect(await heading("2 more seated, only 1 moved")).toBeInTheDocument();
    expect(solve.mock.calls[1][0]).toMatchObject({ mode: "incremental", baseVersion: 5 });
    expect(screen.getByRole("button", { name: /Table 33 to Table 34/ })).toBeInTheDocument();
  });

  it("explains an impossible list by name", async () => {
    vi.spyOn(client, "solveAndWait").mockResolvedValue({
      status: "INFEASIBLE",
      problems: [{ code: "OVER_CAPACITY", severity: "error", message: "16 over." }],
    });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Try an impossible list" }));
    expect(await heading("This guest list can't be seated")).toBeInTheDocument();
    expect(await heading("Too many guests")).toBeInTheDocument();
  });

  it("says what to do when the service can't be reached", async () => {
    vi.spyOn(client, "getLatestVersion").mockRejectedValue(new TypeError("Failed to fetch"));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Seat everyone" }));
    expect(await heading("The plan couldn't be made")).toBeInTheDocument();
    expect(screen.getByText(/isn't answering/)).toBeInTheDocument();
  });
});
