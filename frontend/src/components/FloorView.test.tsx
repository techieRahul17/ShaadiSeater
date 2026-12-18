import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TableView } from "../lib/plan";
import { FloorView } from "./FloorView";
import { TableDetail } from "./TableDetail";

const chip = (id: string, extra: Partial<TableView["guests"][number]> = {}) => ({
  id,
  name: `Guest ${id}`,
  elderly: false,
  wheelchair: false,
  warmthPriority: false,
  keepApart: false,
  tentative: false,
  moved: false,
  isNew: false,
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
    guests: [chip("A", { elderly: true }), chip("B", { moved: true, movedFrom: "T02" })],
  },
  { id: "T02", name: "Table 2", x: 3, y: 0, capacity: 10, warmth: 1, accessible: false, zone: "door", guests: [] },
];

describe("FloorView", () => {
  it("draws every table with occupancy and accessibility", () => {
    render(<FloorView tables={tables} />);
    expect(screen.getByTestId("table-T01")).toHaveTextContent("T1");
    expect(screen.getByTestId("table-T01")).toHaveTextContent("2/2");
    expect(screen.getByTestId("table-T02")).toHaveTextContent("0/10");
    expect(screen.getAllByLabelText("accessible")).toHaveLength(1);
  });

  it("marks guests who need warmth and guests who moved", () => {
    render(<FloorView tables={tables} />);
    expect(screen.getByTestId("chip-A")).toHaveClass("chip--warm");
    expect(screen.getByTestId("chip-B")).toHaveClass("chip--moved");
  });

  it("spreads columns across the full width so no table is cut off", () => {
    render(<FloorView tables={tables} />);
    expect(screen.getByTestId("table-T01").style.left).toBe("calc(0% + 0px)");
    expect(screen.getByTestId("table-T02").style.left).toBe("calc(100% - 112px)");
  });

  it("renders an empty room", () => {
    render(<FloorView tables={[]} />);
    expect(screen.getByRole("group", { name: "Floor plan" }).style.height).toBe("176px");
  });

  it("reports the clicked table", () => {
    const onSelect = vi.fn();
    render(<FloorView tables={tables} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId("table-T02"));
    expect(onSelect).toHaveBeenCalledWith("T02");
  });
});

describe("TableDetail", () => {
  it("explains why each guest sits here", () => {
    render(<TableDetail table={tables[0]} />);
    expect(screen.getByText(/elderly: warm seat/)).toBeInTheDocument();
    expect(screen.getByText(/moved from T02/)).toBeInTheDocument();
  });
});
