import type { Table } from "../api/types";

export const MAX_TABLES = 300;

export interface TableGroup {
  seats: number;
  tables: number;
}

export interface HallPlan {
  groups: TableGroup[];
  entrance: "left" | "centre" | "right";
  heat: "fireplace" | "even";
  /** Set once the planner has edited the warmth of a row by hand. */
  rowWarmth?: number[];
  /** Table numbers a wheelchair can reach. Unset means the middle aisle. */
  stepFree?: number[];
}

export const DEFAULT_HALL: HallPlan = {
  groups: [
    { seats: 10, tables: 24 },
    { seats: 12, tables: 16 },
  ],
  entrance: "centre",
  heat: "fireplace",
};

export const tableCount = (hall: HallPlan) => hall.groups.reduce((n, g) => n + g.tables, 0);
export const seatCount = (hall: HallPlan) => hall.groups.reduce((n, g) => n + g.tables * g.seats, 0);

/** A hall a little wider than it is deep: 40 tables make 5 rows of 8. */
export function shapeOf(count: number): { columns: number; rows: number } {
  const columns = Math.max(1, Math.ceil(Math.sqrt(count * 1.6)));
  return { columns, rows: Math.ceil(count / columns) };
}

export function defaultRowWarmth(rows: number, heat: HallPlan["heat"]): number[] {
  return Array.from({ length: rows }, (_, r) => {
    if (heat === "even") return rows > 1 && r === 0 ? 4 : 7;
    return rows === 1 ? 7 : Math.round(2 + (8 * r) / (rows - 1));
  });
}

export function rowWarmthOf(hall: HallPlan): number[] {
  const { rows } = shapeOf(tableCount(hall));
  return defaultRowWarmth(rows, hall.heat).map((w, r) => hall.rowWarmth?.[r] ?? w);
}

/** The two columns either side of the middle aisle. */
export function defaultStepFree(count: number): number[] {
  const { columns } = shapeOf(count);
  const right = Math.floor(columns / 2);
  const aisle = new Set([right, Math.max(0, right - 1)]);
  return Array.from({ length: count }, (_, i) => i + 1).filter((n) => aisle.has((n - 1) % columns));
}

export function stepFreeOf(hall: HallPlan): number[] {
  const count = tableCount(hall);
  return (hall.stepFree ?? defaultStepFree(count)).filter((n) => n <= count);
}

/** Lay the tables out in rows from the door to the fireplace, and work out warmth, zone and access. */
export function buildTables(hall: HallPlan): Table[] {
  const sizes = hall.groups.flatMap((g) => Array<number>(g.tables).fill(g.seats));
  const { columns, rows } = shapeOf(sizes.length);
  const warmth = rowWarmthOf(hall);
  const stepFree = new Set(stepFreeOf(hall));
  const firstRow = Math.min(columns, sizes.length);
  const doorWidth = Math.max(1, Math.ceil(firstRow / 3));
  const doorStart = { left: 0, centre: Math.floor((firstRow - doorWidth) / 2), right: firstRow - doorWidth }[hall.entrance];
  const digits = Math.max(2, String(sizes.length).length);
  return sizes.map((capacity, i) => {
    const row = Math.floor(i / columns);
    const column = i % columns;
    const byDoor = row === 0 && column >= doorStart && column < doorStart + doorWidth;
    return {
      id: `T${String(i + 1).padStart(digits, "0")}`,
      name: `Table ${i + 1}`,
      capacity,
      warmth: Math.max(0, warmth[row] - (byDoor ? 1 : 0)),
      accessible: stepFree.has(i + 1),
      zone: byDoor ? "door" : hall.heat === "fireplace" && rows > 1 && row === rows - 1 ? "fireplace" : "hall",
      x: 2 + column * 3,
      y: 2 + row * 3,
    };
  });
}
