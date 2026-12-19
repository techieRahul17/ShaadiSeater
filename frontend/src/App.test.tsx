import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import type { Plan, SolveRequest } from "./api/types";
import template from "../../data/templates/guest-list-template.csv?raw";
import { allEvents, forgetEvents, nameFromId, newEventId } from "./lib/events";
import { forgetPlan } from "./lib/plans";

const plan = (extra: Partial<Plan> = {}): Plan => ({
  eventId: "demo-wedding",
  mode: "full",
  version: 1,
  assignments: { G0001: "T33" },
  tables: [],
  moved: [],
  newlySeated: [],
  removed: [],
  stats: { cost: 0, breakdown: { warmth: 0, split: 0, balance: 0, churn: 0 }, seated: 388, seats: 432, churn: 0, tries: 4 },
  ...extra,
});

const solved = (extra: Partial<Plan> = {}) => ({ status: "SOLVED" as const, plan: plan(extra) });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const file = (text: string, name = "guests.csv") => new File([text], name, { type: "text/csv" });

async function visit(hash: string) {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

/** A fresh page load: nothing in memory, only what the browser stored. */
function reload() {
  const ids = allEvents().map((e) => e.id);
  forgetEvents();
  ids.forEach(forgetPlan);
  return render(<App />);
}

let solve: MockInstance<typeof client.solveAndWait>;
let saved: MockInstance<typeof client.getSavedPlan>;

beforeEach(() => {
  localStorage.clear();
  forgetEvents();
  window.location.hash = "";
  solve = vi.spyOn(client, "solveAndWait");
  saved = vi.spyOn(client, "getSavedPlan").mockResolvedValue(null);
});
afterEach(() => vi.restoreAllMocks());

async function openDemo() {
  const page = render(<App />);
  await visit(`#/events/${allEvents()[0].id}`);
  return page;
}

describe("events", () => {
  it("lists the demo and leads to it", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Events", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the demo wedding" })).toHaveAttribute("href", `#/events/${allEvents()[0].id}`);
    expect(screen.getByText("388 of 400")).toBeInTheDocument();
    expect(screen.getByText("Not seated yet")).toBeInTheDocument();
  });

  it("gives every event its own id, so strangers don't share a plan", () => {
    expect(newEventId("Asha & Rohan's Wedding!")).toMatch(/^asha-rohan-s-wedding-[a-z0-9]{10}$/);
    expect(newEventId("\u0936\u093e\u0926\u0940")).toMatch(/^event-[a-z0-9]{10}$/);
    expect(nameFromId("demo-wedding-ab12cd34ef")).toBe("Demo wedding");
  });
});

describe("seating plan", () => {
  it("seats everyone on the latest saved version, then adds the late family", async () => {
    saved.mockResolvedValue({ version: 4, plan: plan({ version: 4 }) });
    solve.mockResolvedValueOnce(solved({ version: 5 }));
    await openDemo();
    expect(button("Add a late family")).toBeDisabled();

    fireEvent.click(button("Seat everyone"));
    expect(await screen.findByText("Everyone has a seat.")).toBeInTheDocument();
    expect(solve.mock.calls[0][0].baseVersion).toBe(4);
    expect(solve.mock.calls[0][0].eventId).toBe(allEvents()[0].id);

    solve.mockResolvedValueOnce(
      solved({
        mode: "incremental",
        version: 6,
        moved: [{ guestId: "G0001", from: "T33", to: "T34" }],
        newlySeated: ["G9001", "G9002"],
        stats: { ...plan().stats, seated: 390, churn: 1 },
      }),
    );
    fireEvent.click(button("Add a late family"));
    expect(await screen.findByText("2 more seated, only 1 moved.")).toBeInTheDocument();
    expect(solve.mock.calls[1][0]).toMatchObject({ mode: "incremental", baseVersion: 5 });
    expect(button(/Table 33 to Table 34/)).toBeInTheDocument();
    expect(button("Add a late family")).toBeDisabled();
  });

  it("brings the plan back after a reload", async () => {
    solve.mockResolvedValueOnce(solved());
    const page = await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    page.unmount();

    saved.mockResolvedValue({ version: 1, plan: plan() });
    reload();
    expect(await screen.findByText("388 of 388 attending")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("table-T33"));
    expect(screen.getByRole("row", { name: /Dadaji Ramprasad Sharma/ })).toBeInTheDocument();
  });

  it("opens an event from a link on another device", async () => {
    const request: SolveRequest = {
      eventId: "rao-sangeet-ab12cd34ef",
      tables: [{ id: "T1", name: "Table 1", capacity: 2 }],
      guests: [{ id: "A", name: "Asha Rao", rsvp: "yes" }],
    };
    saved.mockResolvedValue({ version: 2, plan: plan({ assignments: { A: "T1" }, version: 2 }), request });
    render(<App />);
    await visit("#/events/rao-sangeet-ab12cd34ef");
    expect(await screen.findByRole("heading", { name: /Rao sangeet/, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Table 1, 1 of 2 seats filled/ })).toBeInTheDocument();
  });

  it("says so when a link leads nowhere", async () => {
    render(<App />);
    await visit("#/events/nothing-here");
    expect(await screen.findByRole("heading", { name: "Event not found" })).toBeInTheDocument();
  });

  it("explains an impossible list and keeps the current plan", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    solve.mockResolvedValueOnce({ status: "INFEASIBLE", problems: [{ code: "OVER_CAPACITY", severity: "error", message: "16 over." }] });
    fireEvent.click(button("Try an impossible list"));
    expect(await screen.findByText("This guest list can't be seated.")).toBeInTheDocument();
    expect(screen.getByText("Too many guests")).toBeInTheDocument();
    expect(screen.getByText("388 of 388 attending")).toBeInTheDocument();
  });

  it("offers the newer plan after a conflict", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    solve.mockResolvedValueOnce({ status: "CONFLICT" });
    fireEvent.click(button("Seat everyone"));
    const load = await screen.findByRole("button", { name: "Load the latest plan" });
    const { tables, parties, guests } = solve.mock.calls[0][0];
    saved.mockResolvedValue({ version: 9, plan: plan({ version: 9 }), request: { eventId: "x", tables, parties, guests } });
    fireEvent.click(load);
    expect(await screen.findByText("9, full plan")).toBeInTheDocument();
  });

  it("says what to do when the service can't be reached", async () => {
    saved.mockRejectedValue(new TypeError("Failed to fetch"));
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    expect(await screen.findByText(/isn't answering/)).toBeInTheDocument();
  });

  it("starts the demo over with a new id", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    const before = allEvents()[0].id;
    fireEvent.click(button("Start over"));
    expect(await screen.findByText("0 of 388 attending")).toBeInTheDocument();
    expect(allEvents()[0].id).not.toBe(before);
  });

  it("adds uploaded guests to the plan, and only when the file is clean", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    fireEvent.click(button("Add guests"));
    const dialog = screen.getByRole("dialog", { name: "Add guests" });
    const input = within(dialog).getByLabelText("Guest list file");

    fireEvent.change(input, { target: { files: [file("name,family\nNeel,New\nNeel,New")] } });
    expect(await within(dialog).findByText(/appears twice/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Seat guests" })).toBeDisabled();

    fireEvent.change(input, { target: { files: [file("name,family\nNeel,New\nTara,New")] } });
    solve.mockResolvedValueOnce(solved({ mode: "incremental", version: 2, newlySeated: ["a", "b"], stats: { ...plan().stats, seated: 390 } }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Seat 2 guests" }));
    expect(await screen.findByText("2 more seated, only 0 moved.")).toBeInTheDocument();
    const sent = solve.mock.calls[1][0];
    expect(sent).toMatchObject({ mode: "incremental", baseVersion: 1 });
    expect(sent.guests.slice(-2).map((g) => g.name)).toEqual(["Neel", "Tara"]);
  });
});

describe("create event", () => {
  const next = () => fireEvent.click(button("Next"));

  it("goes from an uploaded list to a seated event", async () => {
    render(<App />);
    await visit("#/events/new");
    next();
    expect(screen.getByText("Give the event a name.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Anand wedding" } });
    next();

    fireEvent.change(screen.getByLabelText("Number of tables, group 1"), { target: { value: "1" } });
    fireEvent.click(button("Remove group 2"));
    expect(screen.getByText("1 table, 10 seats")).toBeInTheDocument();
    next();

    next();
    expect(screen.getByText(/Choose a guest list/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Guest list file"), { target: { files: [file(template)] } });
    expect(await screen.findByText("10 guests read with no errors.")).toBeInTheDocument();
    next();

    fireEvent.click(screen.getByRole("switch", { name: /Hold seats/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Thorough/ }));
    next();
    expect(screen.getByText("7 guests")).toBeInTheDocument();

    solve.mockResolvedValueOnce({ status: "INFEASIBLE", problems: [{ code: "PARTY_TOO_LARGE", severity: "error", message: "Too big." }] });
    fireEvent.click(button("Create event and seat everyone"));
    expect(await screen.findByText("This guest list can't be seated.")).toBeInTheDocument();
    const sent = solve.mock.calls[0][0];
    expect(sent.eventId).toMatch(/^anand-wedding-/);
    expect(sent.tables).toHaveLength(1);
    expect(sent.options).toMatchObject({ tries: 8 });
    expect(sent.guests.filter((g) => g.rsvp === "no")).toHaveLength(3);

    // The rule only changes what is sent. The replies themselves are kept.
    expect(allEvents()[1].request!.guests.filter((g) => g.rsvp === "pending")).toHaveLength(2);
    await visit("#/events");
    expect(screen.getByText("Anand wedding can't be seated yet.")).toBeInTheDocument();

    await visit(`#/events/${allEvents()[1].id}/edit`);
    expect(screen.getByLabelText("Event name")).toHaveValue("Anand wedding");
    await visit("#/events");
    fireEvent.click(button("Remove Anand wedding"));
    fireEvent.click(button("Remove event"));
    await waitFor(() => expect(allEvents()).toHaveLength(1));
  });
});

describe("print", () => {
  it("draws the chart, the A to Z list and the table cards", async () => {
    const id = allEvents()[0].id;
    const { tables, parties, guests } = (await import("../../data/seed/wedding_400.json")).default as SolveRequest;
    saved.mockResolvedValue({ version: 1, plan: plan(), request: { eventId: id, tables, parties, guests } });
    render(<App />);
    await visit(`#/events/opened-from-link/print?sheets=chart,index,cards`);
    expect(await screen.findByRole("region", { name: "Seating chart, page 1" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Find your seat, page 1" })).toHaveTextContent("Dadaji Ramprasad Sharma33");
    expect(screen.getByRole("region", { name: "Table cards: Table 33" })).toHaveTextContent("Elderly");
  });
});
