import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TableView } from "../lib/plan";
import { planCsv } from "./DownloadDialog";
import { FloorView } from "./FloorView";
import { GuestFinder } from "./GuestFinder";
import { TableDetail } from "./TableDetail";

const guest = (id: string, extra: Partial<TableView["guests"][number]> = {}) => ({
  id,
  name: `Guest ${id}`,
  elderly: false,
  wheelchair: false,
  warmthPriority: false,
  apartFrom: [],
  tentative: false,
  moved: false,
  isNew: false,
  pinned: false,
  ...extra,
});

const tables: TableView[] = [
  {
    id: "T01",
    name: "Table 1",
    x: 0,
    y: 0,
    capacity: 2,
    warmth: 9,
    accessible: true,
    zone: "fireplace",
    guests: [guest("A", { elderly: true, partyName: "Rao family" }), guest("B", { moved: true, movedFrom: "T02" })],
  },
  { id: "T02", name: "Table 2", x: 3, y: 0, capacity: 10, warmth: 1, accessible: false, zone: "door", guests: [] },
];

describe("FloorView", () => {
  it("describes every table to assistive technology", () => {
    render(<FloorView tables={tables} onSelect={() => {}} />);
    expect(
      screen.getByRole("button", { name: "Table 1, 2 of 2 seats filled, warmth 9 of 10, wheelchair accessible" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Table 2, 0 of 10 seats filled, warmth 1 of 10" })).toBeInTheDocument();
  });

  it("offers no buttons when there is nothing to select, and marks the chosen table", () => {
    render(<FloorView tables={tables} selected="T02" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const table = screen.getByRole("img", { name: /^Table 2,/ });
    expect(table).toHaveAttribute("aria-current", "location");
    expect(table).not.toHaveAttribute("tabindex");
  });

  it("draws a chair for every seat, filled or free", () => {
    render(<FloorView tables={tables} />);
    expect(screen.getByTestId("table-T01").querySelectorAll(".seat")).toHaveLength(2);
    expect(screen.getByTestId("table-T02").querySelectorAll(".seat-empty")).toHaveLength(10);
  });

  it("marks guests who moved and the guest being looked for", () => {
    render(<FloorView tables={tables} highlightedGuest="A" />);
    expect(screen.getByTestId("seat-A")).toHaveClass("seat--found");
    expect(screen.getByTestId("seat-B")).toHaveClass("seat--moved");
    expect(screen.getByTestId("seat-B")).not.toHaveClass("seat--found");
  });

  it("picks out the guests with one need and fades the rest", () => {
    render(<FloorView tables={tables} focus="warm" />);
    expect(screen.getByTestId("seat-A")).toHaveClass("seat--match");
    expect(screen.getByTestId("seat-B")).toHaveClass("seat--faded");
  });

  it("can draw initials or an occupancy ring instead of dots", () => {
    const { container, rerender } = render(<FloorView tables={tables} look="initials" />);
    expect(screen.getByTestId("seat-A")).toHaveTextContent("GA");
    rerender(<FloorView tables={tables} look="ring" />);
    expect(container.querySelectorAll(".seat")).toHaveLength(0);
    expect(container.querySelectorAll(".occupancy--taken")).toHaveLength(1);
  });

  it("draws one path per journey and skips tables that no longer exist", () => {
    const moves = [
      { from: "T02", to: "T01", names: ["Guest B"] },
      { from: "GONE", to: "T01", names: ["Guest C"] },
    ];
    const { container } = render(<FloorView tables={tables} moves={moves} />);
    expect(container.querySelectorAll(".journey__end")).toHaveLength(1);
  });

  it("keeps every table inside the drawing", () => {
    render(<FloorView tables={tables} />);
    const [, , width, height] = screen.getByRole("group", { name: "Floor plan" }).getAttribute("viewBox")!.split(" ").map(Number);
    for (const t of tables) {
      const [x, y] = screen.getByTestId(`table-${t.id}`).getAttribute("transform")!.match(/[\d.]+/g)!.map(Number);
      expect(x).toBeGreaterThan(56);
      expect(x).toBeLessThan(width - 56);
      expect(y).toBeGreaterThan(56);
      expect(y).toBeLessThan(height - 56);
    }
  });

  it("renders an empty room", () => {
    render(<FloorView tables={[]} />);
    expect(screen.getByRole("group", { name: "Floor plan" })).toBeInTheDocument();
  });

  it("reports the chosen table by mouse and keyboard", () => {
    const onSelect = vi.fn();
    render(<FloorView tables={tables} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId("table-T02"));
    fireEvent.keyDown(screen.getByTestId("table-T01"), { key: "Enter" });
    fireEvent.keyDown(screen.getByTestId("table-T01"), { key: "Tab" });
    expect(onSelect.mock.calls).toEqual([["T02"], ["T01"]]);
  });
});

describe("TableDetail", () => {
  it("lists each guest with their family and needs", () => {
    render(<TableDetail table={tables[0]} tableName={(id) => (id === "T02" ? "Table 2" : id)} />);
    expect(screen.getByRole("row", { name: "Guest A Rao Elderly" })).toBeInTheDocument();
    expect(screen.getByText("Moved from Table 2")).toBeInTheDocument();
  });
});

describe("GuestFinder", () => {
  it("finds a guest by part of their name", () => {
    const onFind = vi.fn();
    render(<GuestFinder tables={tables} onFind={onFind} />);
    fireEvent.change(screen.getByLabelText("Find a guest"), { target: { value: "guest b" } });
    fireEvent.click(screen.getByRole("button", { name: /Guest B/ }));
    expect(onFind).toHaveBeenCalledWith("T01", "B");
  });

  it("says so when nobody matches", () => {
    render(<GuestFinder tables={tables} onFind={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Find a guest"), { target: { value: "zzz" } });
    expect(screen.getByText("No seated guest has that name.")).toBeInTheDocument();
  });
});

describe("planCsv", () => {
  it("writes one row per guest and can't be read as a formula", () => {
    const csv = planCsv([{ ...tables[0], guests: [guest("A", { name: "=SUM(1)", partyName: "Rao, Pune", elderly: true, meal: "nonveg" })] }]);
    expect(csv.split("\r\n")[1]).toBe(`Table 1,'=SUM(1),"Rao, Pune",yes,no,no,,yes,non-veg`);
  });
});
