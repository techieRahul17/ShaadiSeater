import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import type { Plan, Progress, RunCost, SolveRequest, StepState } from "./api/types";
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

  it("compares a repair with planning from scratch, without saving the second plan", async () => {
    solve.mockResolvedValueOnce(solved({ assignments: { G0001: "T33", G0002: "T01" } }));
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    expect(screen.queryByRole("button", { name: "Compare with starting again" })).not.toBeInTheDocument();

    solve.mockResolvedValueOnce(
      solved({ mode: "incremental", version: 2, assignments: { G0001: "T33", G0002: "T01", G9001: "T33" }, newlySeated: ["G9001"] }),
    );
    fireEvent.click(button("Add a late family"));
    await screen.findByText("1 more seated, only 0 moved.");

    solve.mockResolvedValueOnce({ status: "CONFLICT" });
    fireEvent.click(button("Compare with starting again"));
    expect(await screen.findByText(/needs an update before it can compare/)).toBeInTheDocument();

    solve.mockResolvedValueOnce(solved({ assignments: { G0001: "T02", G0002: "T03", G9001: "T33" } }));
    fireEvent.click(button("Compare with starting again"));
    expect(await screen.findByRole("heading", { name: "Repairing the plan spared 2 guests a move" })).toBeInTheDocument();
    expect(solve.mock.calls[3][0]).toMatchObject({ mode: "full", dryRun: true, baseVersion: 0 });
    expect(solve.mock.calls[3][0].previousAssignments).toBeUndefined();
    expect(allEvents()[0].saved?.version).toBe(2);
    expect(screen.getByText("2, with late changes")).toBeInTheDocument();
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

  it("shows the AWS workflow live, then how long each step took", async () => {
    const progress = (states: StepState[], done: number, ms: (number | undefined)[] = []): Progress => ({
      source: "step-functions",
      steps: (["validate", "feasibility", "seed", "refine", "verify"] as const).map((id, i) => ({ id, state: states[i], ms: ms[i] })),
      searches: { total: 4, done },
    });
    let finish!: () => void;
    solve.mockImplementationOnce(async (_request, _opts, onTick) => {
      onTick?.(700, { status: "RUNNING", progress: progress(["done", "done", "done", "running", "waiting"], 1, [110, 40, 260]) });
      await new Promise<void>((resolve) => (finish = resolve));
      return { ...solved(), progress: progress(["done", "done", "done", "done", "done"], 4, [110, 40, 260, 1500, 300]) };
    });
    await openDemo();
    fireEvent.click(button("Seat everyone"));

    const flow = await screen.findByRole("region", { name: "Solve workflow" });
    expect(within(flow).getByText("AWS Step Functions")).toBeInTheDocument();
    expect(within(flow).getByText("Live")).toBeInTheDocument();
    expect(within(flow).getByText(/1 of 4 searches/)).toBeInTheDocument();
    expect(within(flow).getByText("ParallelRefine").closest("li")).toHaveClass("is-running");

    await act(async () => finish());
    expect(await screen.findByText("Everyone has a seat.")).toBeInTheDocument();
    const after = screen.getByRole("region", { name: "Solve workflow" });
    expect(within(after).getByText("2.2 s of work")).toBeInTheDocument();
    expect(within(after).getByText(/1\.5 s/)).toBeInTheDocument();
    expect(within(after).getByText(/4 of 4 searches/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Solve workflow" })).not.toBeInTheDocument();
  });

  it("shows what a run costs on AWS, and still knows after a reload", async () => {
    const cost: RunCost = {
      usd: 0.00055,
      region: "ap-south-1",
      items: [
        { service: "lambda", quantity: 14, gbSeconds: 11.2, usd: 0.00015 },
        { service: "step-functions", quantity: 12, usd: 0.0004 },
      ],
    };
    const progress: Progress = { source: "step-functions", steps: [{ id: "validate", state: "done", ms: 90 }], searches: { total: 4, done: 4 } };
    solve.mockResolvedValueOnce({ ...solved(), cost, progress });
    const page = await openDemo();
    fireEvent.click(button("Seat everyone"));
    expect(await screen.findByText(/This run cost about/)).toHaveTextContent("This run cost about $0.00055");
    fireEvent.click(button("See the cost by service"));
    const dialog = screen.getByRole("dialog", { name: "What this run costs on AWS" });
    expect(within(dialog).getByText("$0.55")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("row")[1]).toHaveTextContent("Step Functions12 workflow steps$0.0004073%");
    page.unmount();

    saved.mockResolvedValue({ version: 1, plan: plan() });
    reload();
    expect(await screen.findByRole("button", { name: "About $0.00055 on AWS" })).toBeInTheDocument();
  });

  it("shows which workflow step refused an impossible list", async () => {
    solve.mockResolvedValueOnce({
      status: "INFEASIBLE",
      problems: [{ code: "OVER_CAPACITY", severity: "error", message: "16 over." }],
      progress: {
        source: "local",
        steps: [
          { id: "validate", state: "done", ms: 90 },
          { id: "feasibility", state: "stopped", ms: 30 },
          { id: "seed", state: "skipped" },
          { id: "refine", state: "skipped" },
          { id: "verify", state: "skipped" },
        ],
        searches: { total: 0, done: 0 },
      },
    });
    await openDemo();
    fireEvent.click(button("Try an impossible list"));
    const flow = await screen.findByRole("region", { name: "Solve workflow" });
    expect(within(flow).getByText("Stopped at check it can fit")).toBeInTheDocument();
    expect(within(flow).getByText("CheckFeasibility").closest("li")).toHaveClass("is-stopped");
    expect(within(flow).getByText("GreedySeed").closest("li")).toHaveClass("is-skipped");
  });

  it("works without progress from an older server", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    expect(screen.queryByRole("region", { name: "Solve workflow" })).not.toBeInTheDocument();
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

describe("guest QR code", () => {
  const hall: SolveRequest = {
    eventId: "rao-sangeet-ab12cd34ef",
    tables: [
      { id: "T1", name: "Table 1", capacity: 4, warmth: 9, zone: "fireplace" },
      { id: "T2", name: "Table 2", capacity: 4, accessible: true },
    ],
    guests: [
      { id: "A", name: "Asha Rao", rsvp: "yes", warmthPriority: true },
      { id: "B", name: "Ravi Rao", rsvp: "yes" },
      { id: "C", name: "Zoë Das", rsvp: "yes" },
    ],
  };
  const seated = () => ({ version: 3, plan: plan({ assignments: { A: "T1", B: "T1", C: "T2" }, version: 3 }), request: hall });
  // Plans stay cached per event for the life of the page, so every test opens its own event.
  let n = 0;
  let id = "";
  beforeEach(() => {
    id = `rao-sangeet-qr${++n}`;
  });
  const type = (text: string) => fireEvent.change(screen.getByLabelText(/Find your seat/), { target: { value: text } });

  it("lets a guest find their table from the link, on a phone that has never seen the event", async () => {
    saved.mockResolvedValue(seated());
    render(<App />);
    await visit(`#/events/${id}/seat`);
    expect(await screen.findByRole("heading", { name: /Find your seat/ })).toBeInTheDocument();
    expect(saved).toHaveBeenCalledWith(id, expect.anything());

    type("r");
    expect(screen.queryByRole("list", { name: "Matching guests" })).not.toBeInTheDocument();
    type("RAO");
    const results = screen.getByRole("list", { name: "Matching guests" });
    expect(within(results).getAllByRole("button")).toHaveLength(2);

    fireEvent.click(within(results).getByRole("button", { name: /Asha Rao/ }));
    const ticket = screen.getByRole("heading", { name: "Your table 1" });
    expect(ticket).toHaveFocus();
    expect(screen.getByText("Welcome, Asha")).toBeInTheDocument();
    expect(screen.getByText("By the fireplace")).toBeInTheDocument();
    expect(screen.getByText("A warm seat, as asked")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: /At your table/ })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Ravi Rao"]);
    expect(screen.getByRole("img", { name: /^Table 1,/ })).toHaveAttribute("aria-current", "location");
    expect(screen.queryByRole("link", { name: "Events" })).not.toBeInTheDocument();

    fireEvent.click(button(/Not you\? Search again/));
    type("zoe");
    fireEvent.click(screen.getByRole("button", { name: /Zoë Das/ }));
    expect(screen.getByRole("heading", { name: "Your table 2" })).toBeInTheDocument();
    expect(screen.getByText("Step-free table")).toBeInTheDocument();
  });

  it("says when nobody has that name", async () => {
    saved.mockResolvedValue(seated());
    render(<App />);
    await visit(`#/events/${id}/seat`);
    await screen.findByRole("heading", { name: /Find your seat/ });
    type("Nobody");
    expect(screen.getByText(/No guest with that name has a seat/)).toBeInTheDocument();
  });

  it("tells guests to come back when there is no plan yet", async () => {
    render(<App />);
    await visit(`#/events/${id}/seat`);
    expect(await screen.findByRole("heading", { name: "Seating isn't ready yet" })).toBeInTheDocument();
  });

  it("offers to try again when the plan can't be loaded", async () => {
    saved.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(seated());
    render(<App />);
    await visit(`#/events/${id}/seat`);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: /Find your seat/ })).toBeInTheDocument();
  });

  it("opens a family's WhatsApp link on their own seats, and lets a guest pass the page on", async () => {
    const families = { ...hall, parties: [{ id: "P1", name: "Rao family (bride's side)" }], guests: hall.guests.map((g) => (g.id === "C" ? g : { ...g, partyId: "P1" })) };
    saved.mockResolvedValue({ ...seated(), request: families });
    render(<App />);
    await visit(`#/events/${id}/seat?family=P1`);
    expect(await screen.findByRole("heading", { name: "Rao family" })).toBeInTheDocument();
    expect(screen.getByText(/all together at table 1/)).toBeInTheDocument();
    expect(screen.queryByText("Zo\u00eb Das")).not.toBeInTheDocument();
    fireEvent.click(button(/Ravi Rao/));
    expect(screen.getByText("Welcome, Ravi")).toBeInTheDocument();
    const share = screen.getByRole("link", { name: "Share with family and friends" }).getAttribute("href")!;
    expect(new URL(share).searchParams.get("text")).toContain("I'm at table 1");
    fireEvent.click(button("See the whole family"));
    expect(screen.getByRole("heading", { name: "Rao family" })).toBeInTheDocument();

    await visit(`#/events/${id}/seat?guest=C`);
    expect(await screen.findByText("Welcome, Zo\u00eb")).toBeInTheDocument();
    await visit(`#/events/${id}/seat?guest=GONE`);
    expect(await screen.findByText(/no longer has a seat/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Find your seat/)).toBeInTheDocument();
  });

  it("sends each family its own link on WhatsApp and keeps count", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    expect(button("WhatsApp")).toBeDisabled();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");
    fireEvent.click(button("WhatsApp"));
    const dialog = screen.getByRole("dialog", { name: "Share on WhatsApp" });
    const send = within(dialog).getByRole("link", { name: "Send to Sharma family on WhatsApp" });
    const text = new URL(send.getAttribute("href")!).searchParams.get("text")!;
    expect(text).toContain(`#/events/${allEvents()[0].id}/seat?family=P001`);
    fireEvent.click(send);
    expect(within(dialog).getByText(/of 1 opened/)).toHaveTextContent("1 of 1 opened");
    expect(within(dialog).getByRole("link", { name: "Send again to Sharma family on WhatsApp" })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Find a family or guest"), { target: { value: "ramprasad" } });
    expect(within(dialog).getByRole("link", { name: "Send to Dadaji Ramprasad Sharma on WhatsApp" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Only those left" }));
    expect(within(dialog).queryByRole("link", { name: /Send again/ })).not.toBeInTheDocument();
  });

  it("shows the code on the plan page once there is a plan, and prints it as a poster", async () => {
    solve.mockResolvedValueOnce(solved());
    await openDemo();
    expect(button("Guest QR code")).toBeDisabled();
    fireEvent.click(button("Seat everyone"));
    await screen.findByText("Everyone has a seat.");

    fireEvent.click(button("Guest QR code"));
    const dialog = screen.getByRole("dialog", { name: "Guests find their own seat" });
    const link = `${window.location.origin}/#/events/${allEvents()[0].id}/seat`;
    expect(within(dialog).getByRole("img", { name: `QR code that opens ${link}` })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open the guest page" })).toHaveAttribute("href", link);
    expect(within(dialog).getByText("Phones can't open this link yet")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Print a poster/ }));
    await act(async () => window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(await screen.findByRole("region", { name: "QR poster" })).toHaveTextContent("Find your seat");
  });
});
