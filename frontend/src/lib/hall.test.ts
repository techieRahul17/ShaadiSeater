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

  it("uses hand-set warmth and access", () => {
    const hall: HallPlan = { groups: [{ seats: 8, tables: 6 }], entrance: "left", heat: "even", rowWarmth: [1, 9], stepFree: [6] };
    const tables = buildTables(hall);
    expect(tables.map((t) => t.warmth)).toEqual([0, 0, 1, 1, 9, 9]);
    expect(tables.map((t) => t.accessible)).toEqual([false, false, false, false, false, true]);
  });

  it.each([1, 2, 3, 7, 12, 100, 300])("gives %i tables unique places and valid values", (count) => {
    for (const entrance of ["left", "centre", "right"] as const) {
      const tables = buildTables({ groups: [{ seats: 10, tables: count }], entrance, heat: "fireplace" });
      expect(new Set(tables.map((t) => t.id)).size).toBe(count);
      expect(new Set(tables.map((t) => `${t.x},${t.y}`)).size).toBe(count);
      expect(tables.every((t) => t.warmth! >= 0 && t.warmth! <= 10)).toBe(true);
      expect(tables.some((t) => t.zone === "door")).toBe(true);
      expect(tables.some((t) => t.accessible)).toBe(true);
    }
  });
});
