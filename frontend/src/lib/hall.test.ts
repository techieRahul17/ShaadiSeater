import { describe, expect, it } from "vitest";
import { DEFAULT_HALL, type HallPlan, buildTables, seatCount, shapeOf, stepFreeOf } from "./hall";

describe("buildTables", () => {
  it("lays the default hall out like the demo: five rows of eight, cold to warm", () => {
    const tables = buildTables(DEFAULT_HALL);
    expect(tables).toHaveLength(40);
    expect(seatCount(DEFAULT_HALL)).toBe(432);
    expect(shapeOf(40)).toEqual({ columns: 8, rows: 5 });
    expect([0, 8, 16, 24, 32].map((i) => tables[i].warmth)).toEqual([2, 4, 6, 8, 10]);
    expect(tables.filter((t) => t.zone === "door").map((t) => t.id)).toEqual(["T03", "T04", "T05"]);
    expect(tables.filter((t) => t.zone === "fireplace")).toHaveLength(8);
    expect(stepFreeOf(DEFAULT_HALL)).toEqual([4, 5, 12, 13, 20, 21, 28, 29, 36, 37]);
  });

  it("warms the hall column by column when the fire is on a side wall", () => {
    const left = buildTables({ ...DEFAULT_HALL, heat: "left" });
    expect(left.slice(8, 16).map((t) => t.warmth)).toEqual([10, 9, 8, 7, 5, 4, 3, 2]);
    expect(left.filter((t) => t.zone === "fireplace").map((t) => t.id)).toEqual(["T01", "T09", "T17", "T25", "T33"]);
    const right = buildTables({ ...DEFAULT_HALL, heat: "right", rowWarmth: [0, 0, 0, 0, 0, 0, 0, 9] });
    expect(right.filter((t) => t.warmth === 9).map((t) => t.id)).toEqual(["T08", "T16", "T24", "T32", "T40"]);
    expect(right.filter((t) => t.zone === "fireplace")).toHaveLength(5);
  });

  it("uses hand-set warmth and access", () => {
    const hall: HallPlan = { groups: [{ seats: 8, tables: 6 }], entrance: "left", heat: "even", rowWarmth: [1, 9], stepFree: [6] };
    const tables = buildTables(hall);
    expect(tables.map((t) => t.warmth)).toEqual([0, 0, 1, 1, 9, 9]);
    expect(tables.map((t) => t.accessible)).toEqual([false, false, false, false, false, true]);
  });

  it.each([1, 2, 3, 7, 12, 100, 300])("gives %i tables unique places and valid values", (count) => {
    for (const [entrance, heat] of [["left", "fireplace"], ["centre", "left"], ["right", "right"], ["left", "left"]] as const) {
      const tables = buildTables({ groups: [{ seats: 10, tables: count }], entrance, heat });
      expect(new Set(tables.map((t) => t.id)).size).toBe(count);
      expect(new Set(tables.map((t) => `${t.x},${t.y}`)).size).toBe(count);
      expect(tables.every((t) => t.warmth! >= 0 && t.warmth! <= 10)).toBe(true);
      expect(tables.some((t) => t.zone === "door")).toBe(true);
      expect(tables.some((t) => t.accessible)).toBe(true);
    }
  });
});
