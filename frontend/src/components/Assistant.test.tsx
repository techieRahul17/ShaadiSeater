import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type MockInstance, afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import * as client from "../api/client";
import type { AssistantAnswer, Plan } from "../api/types";
import { allEvents, demoWedding, forgetEvents, getEvent, requestOf } from "../lib/events";

const plan = (extra: Partial<Plan> = {}): Plan => ({
  eventId: "e",
  mode: "full",
  version: 1,
  assignments: { G0003: "T31", G0010: "T03" },
  tables: [],
  moved: [],
  newlySeated: [],
  removed: [],
  stats: { cost: 0, breakdown: { warmth: 0, split: 0, balance: 0, churn: 0 }, seated: 388, seats: 432, churn: 0, tries: 4 },
  ...extra,
});
const solved = (extra: Partial<Plan> = {}) => ({ status: "SOLVED" as const, plan: plan(extra) });
const answer = (extra: Partial<AssistantAnswer>): AssistantAnswer => ({ reply: "", actions: [], show: null, engine: "bedrock", ...extra });
const seatVikram = answer({ actions: [{ type: "seat", guestIds: ["G0003"], tableId: "T10" }] });

let solve: MockInstance<typeof client.solveAndWait>;
let ask: MockInstance<typeof client.askAssistant>;
let id: string;

/** Stands in for the browser's speech recognition. */
class Mic {
  static last: Mic;
  onresult?: (e: unknown) => void;
  onerror?: (e: unknown) => void;
  onend?: () => void;
  start() {
    Mic.last = this;
  }
  stop() {
    this.onend?.();
  }
  abort() {}
  hear(text: string) {
    act(() => this.onresult?.({ results: [[{ transcript: text }]] }));
  }
}
const spoken: string[] = [];

beforeEach(async () => {
  localStorage.clear();
  forgetEvents();
  spoken.length = 0;
  vi.stubGlobal("webkitSpeechRecognition", Mic);
  vi.stubGlobal("speechSynthesis", { cancel: () => {}, getVoices: () => [], speak: (u: { text: string }) => spoken.push(u.text) });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(readonly text: string) {} });
  vi.spyOn(client, "getSavedPlan").mockResolvedValue(null);
  solve = vi.spyOn(client, "solveAndWait").mockResolvedValueOnce(solved());
  ask = vi.spyOn(client, "askAssistant");
  render(<App />);
  id = allEvents()[0].id;
  await act(async () => {
    window.location.hash = `#/events/${id}`;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(screen.queryByLabelText("Seating assistant")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Seat everyone" }));
  await screen.findByText("Everyone has a seat.");
  fireEvent.click(screen.getByRole("button", { name: /^Ask me/ }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function type(text: string) {
  fireEvent.change(screen.getByLabelText("Tell the assistant what to change"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

it("makes a spoken change through the solver, says what happened, and can undo it", async () => {
  ask.mockResolvedValueOnce(seatVikram);
  solve.mockResolvedValueOnce(solved({ version: 2, mode: "incremental", assignments: { G0003: "T10", G0010: "T03" }, moved: [{ guestId: "G0003", from: "T31", to: "T10" }] }));
  fireEvent.click(screen.getByRole("button", { name: "Talk to the assistant" }));
  Mic.last.hear("seat Vikram Sharma at table 10");
  act(() => Mic.last.stop());

  const said = "Vikram Sharma is at Table 10 now. Nobody else moved.";
  expect(await screen.findByText(said)).toBeInTheDocument();
  expect(spoken).toEqual([said]);
  expect(ask.mock.calls[0][0].message).toBe("seat Vikram Sharma at table 10");
  expect(solve.mock.calls[1][0]).toMatchObject({ mode: "incremental", baseVersion: 1, previousAssignments: { G0003: "T31" } });
  expect(requestOf(getEvent(id)!).guests.find((g) => g.id === "G0003")).toMatchObject({ locked: true, tableId: "T10" });
  expect(screen.getByText("Stays at this table")).toBeInTheDocument();

  solve.mockResolvedValueOnce(solved({ version: 3, mode: "incremental" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText(/^Undone: .Seat Vikram Sharma at table 10./)).toBeInTheDocument();
  expect(solve.mock.calls[2][0]).toMatchObject({ baseVersion: 2, previousAssignments: { G0003: "T31" }, options: { iterations: 0 } });
  expect(requestOf(getEvent(id)!).guests.find((g) => g.id === "G0003")!.locked).toBeUndefined();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
});

it("answers a question, points at the guest and stays quiet when it was typed", async () => {
  ask.mockResolvedValueOnce(answer({ reply: "Vikram is at Table 31.", show: { tableId: "T31", guestId: "G0003" }, engine: "basic" }));
  type("Where is Vikram?");
  expect(await screen.findByText("Vikram is at Table 31.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /Table 31/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Which tables have free seats?" })).toBeInTheDocument();
  expect(spoken).toEqual([]);
  expect(solve).toHaveBeenCalledTimes(1);

  ask.mockResolvedValueOnce(answer({ reply: "Yes." }));
  type("Is he elderly?");
  await screen.findByText("Yes.");
  expect(ask.mock.calls[1][0].history.map((t) => t.text)).toEqual(["Where is Vikram?", "Vikram is at Table 31."]);
});

it("asks which person, takes a tap as the answer, and knows who him is afterwards", async () => {
  ask.mockResolvedValueOnce(answer({ reply: "Sharma could be Vikram Sharma, Dadaji Ramprasad Sharma, Dadiji Kamala Sharma. Say it again with the full name.", engine: "basic" }));
  type("Move Sharma to table 10");
  ask.mockResolvedValueOnce(seatVikram);
  solve.mockResolvedValueOnce(solved({ version: 2, mode: "incremental", assignments: { G0003: "T10", G0010: "T03" } }));
  fireEvent.click(await screen.findByRole("button", { name: "Vikram Sharma, Table 31" }));
  expect(await screen.findByText(/^Vikram Sharma is at Table 10 now/)).toBeInTheDocument();
  expect(ask.mock.calls[1][0].message).toBe("Move Vikram Sharma to table 10");
  expect(screen.queryByRole("list", { name: "Answers" })).not.toBeInTheDocument();

  ask.mockResolvedValueOnce(answer({ reply: "Vikram Sharma is at Table 10.", engine: "basic" }));
  type("Where is he sitting?");
  await screen.findByText("Vikram Sharma is at Table 10.");
  expect(ask.mock.calls[2][0].message).toBe("Where is Vikram Sharma sitting");
});

it("keeps the conversation when the chat is closed and opened again", async () => {
  ask.mockResolvedValueOnce(answer({ reply: "Vikram is at Table 31." }));
  type("Where is Vikram?");
  await screen.findByText("Vikram is at Table 31.");
  fireEvent.keyDown(screen.getByLabelText("Tell the assistant what to change"), { key: "Escape" });
  expect(screen.queryByText("Vikram is at Table 31.")).not.toBeInTheDocument();
  const launcher = screen.getByRole("button", { name: /^Ask me/ });
  expect(launcher).toHaveFocus();
  fireEvent.click(launcher);
  expect(screen.getByText("Vikram is at Table 31.")).toBeInTheDocument();
  expect(screen.getByLabelText("Tell the assistant what to change")).toHaveFocus();
});

it("changes nothing when the rules forbid it, and says why", async () => {
  ask.mockResolvedValueOnce(seatVikram);
  solve.mockResolvedValueOnce({ status: "INFEASIBLE", problems: [{ code: "LOCKED_OVER_CAPACITY", message: "13 guests are locked to table T10, which seats 12.", severity: "error", tableIds: ["T10"] }] });
  type("Seat Vikram at table 10");
  expect(await screen.findByText("I can't do that. 13 guests are meant for Table 10, which seats 12. Nothing was changed.")).toBeInTheDocument();
  expect(getEvent(id)!.saved!.version).toBe(1);
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
});

it("starts again from the newest plan when a guest replied at the same moment", async () => {
  ask.mockResolvedValueOnce(seatVikram);
  solve.mockResolvedValueOnce({ status: "CONFLICT" }).mockResolvedValueOnce(solved({ version: 3, assignments: { G0003: "T10" } }));
  vi.mocked(client.getSavedPlan).mockResolvedValue({ version: 2, plan: plan({ version: 2 }), request: demoWedding });
  type("Seat Vikram at table 10");
  expect(await screen.findByText(/Vikram Sharma is at Table 10 now/)).toBeInTheDocument();
  expect(solve.mock.calls.map(([r]) => r.baseVersion)).toEqual([0, 1, 2]);
});

it("explains a blocked microphone and a service that can't be reached", async () => {
  fireEvent.click(screen.getByRole("button", { name: "Talk to the assistant" }));
  act(() => {
    Mic.last.onerror?.({ error: "not-allowed" });
    Mic.last.onend?.();
  });
  expect(await screen.findByText(/microphone is blocked/)).toBeInTheDocument();
  ask.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  type("Where is Vikram?");
  expect(await screen.findByText(/seating service isn't answering/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText("Tell the assistant what to change")).toHaveValue(""));
});

const moved = () => solved({ version: 2, mode: "incremental", assignments: { G0003: "T10", G0010: "T03" }, moved: [{ guestId: "G0003", from: "T31", to: "T10" }] });

it("moves a guest to the table they are dropped on", async () => {
  let under = "T31";
  document.elementFromPoint = () => screen.getByTestId(`table-${under}`);
  solve.mockResolvedValueOnce(moved());
  const seat = screen.getByTestId("seat-G0003");
  fireEvent.pointerDown(seat, { button: 0, clientX: 10, clientY: 300 });
  fireEvent.pointerMove(window, { clientX: 12, clientY: 300 });
  expect(screen.queryByText("Drop on a table")).not.toBeInTheDocument();
  fireEvent.pointerMove(window, { clientX: 60, clientY: 300 });
  expect(screen.getByText("Drop on a table")).toBeInTheDocument();
  under = "T10";
  fireEvent.pointerMove(window, { clientX: 90, clientY: 300 });
  expect(screen.getByTestId("table-T10")).toHaveClass("table--over");
  fireEvent.pointerUp(window, { clientX: 90, clientY: 300 });

  expect(await screen.findByText(/Vikram Sharma is at Table 10 now/)).toBeInTheDocument();
  expect(solve.mock.calls[1][0].guests.find((g) => g.id === "G0003")).toMatchObject({ locked: true, tableId: "T10" });
  expect(ask).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  expect(document.body).not.toHaveClass("is-dragging");

  solve.mockResolvedValueOnce(solved({ version: 3, mode: "incremental", assignments: { G0003: "T10", G0010: "T03" } }));
  fireEvent.click(screen.getByRole("button", { name: /Let Vikram Sharma be moved again/ }));
  expect(await screen.findByText(/can be moved again when the plan needs it/)).toBeInTheDocument();
  expect(solve.mock.calls[2][0].guests.find((g) => g.id === "G0003")!.locked).toBeUndefined();
});

it("drops nobody on Escape, and leaves a finger free to scroll", () => {
  document.elementFromPoint = () => screen.getByTestId("table-T10");
  const seat = screen.getByTestId("seat-G0003");
  fireEvent.pointerDown(seat, { button: 0, clientX: 10, clientY: 300 });
  fireEvent.pointerMove(window, { clientX: 90, clientY: 300 });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(window, { clientX: 90, clientY: 300 });
  expect(screen.queryByText("Drop on a table")).not.toBeInTheDocument();
  fireEvent(seat, Object.assign(new MouseEvent("pointerdown", { bubbles: true, button: 0 }), { pointerType: "touch" }));
  fireEvent.pointerMove(window, { clientX: 200, clientY: 300 });
  expect(document.body).not.toHaveClass("is-dragging");
  expect(solve).toHaveBeenCalledTimes(1);
});

it("moves a guest without dragging", async () => {
  solve.mockResolvedValueOnce(moved());
  fireEvent.click(screen.getByTestId("table-T31"));
  fireEvent.click(screen.getByRole("button", { name: "Move Vikram Sharma" }));
  expect(screen.getByText(/Choose a table for the Sharma family/)).toBeInTheDocument();
  fireEvent.click(screen.getByTestId("table-T10"));
  expect(await screen.findByText(/Vikram Sharma is at Table 10 now/)).toBeInTheDocument();
  expect(screen.queryByText(/Choose a table/)).not.toBeInTheDocument();
});
