import type { TableView } from "./plan";

export interface Point {
  x: number;
  y: number;
}

export interface Walker {
  id: string;
  kind: "wheelchair" | "warm" | "other";
  /** Why their family is let in when it is. */
  wave: "wheelchair" | "warm" | "other";
  path: Point[];
  /** Distance walked at each point of the path. */
  marks: number[];
  length: number;
  /** Seconds after the door opens. */
  starts: number;
}

const AISLE = 62; // half the distance between two tables
const AROUND = 55; // just outside the chairs
const SEATS = 46;
/** Drawing units a second. */
export const PACE = 270;
const DOOR_OPEN = 8.5; // seconds until the last guest comes in
const WAVES = ["wheelchair", "warm", "other"] as const;

/** The way from the door to one chair: down an aisle, along the row, then around the table. */
function route(door: number, aisle: number, table: Point, angle: number, sway: number): Point[] {
  const row = table.y - AISLE + sway;
  const path = [
    { x: door + sway * 3, y: 0 },
    { x: aisle + sway, y: 30 + sway },
    { x: aisle + sway, y: row },
    { x: table.x, y: row },
  ];
  // The shorter way round, from the top of the table to the chair.
  const turn = Math.atan2(Math.sin(angle + Math.PI / 2), Math.cos(angle + Math.PI / 2));
  const steps = Math.ceil(Math.abs(turn) / 0.35);
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (steps ? (turn * i) / steps : 0);
    path.push({ x: table.x + Math.cos(a) * AROUND, y: table.y + Math.sin(a) * AROUND });
  }
  path.push({ x: table.x + Math.cos(angle) * SEATS, y: table.y + Math.sin(angle) * SEATS });
  return path;
}

/** Everyone's way to their own chair. Families walk in together: wheelchair users' first, then those with elders. */
export function walkers(tables: TableView[], at: Map<string, Point>, door: number, sideways: boolean): Walker[] {
  const turned = (p: Point) => (sideways ? { x: p.y, y: p.x } : p);
  const columns = [...new Set([...at.values()].map((p) => Math.round(turned(p).x)))].sort((a, b) => a - b);
  const gaps = columns.slice(1).map((x, i) => (x + columns[i]) / 2);
  const aisle = gaps.reduce((best, x) => (Math.abs(x - door) < Math.abs(best - door) ? x : best), gaps[0] ?? door - AISLE);

  const groups = new Map<string, { wave: number; people: Omit<Walker, "starts" | "wave">[] }>();
  for (const t of tables) {
    const places = Math.max(t.capacity, t.guests.length);
    t.guests.forEach((g, i) => {
      const kind = g.wheelchair ? "wheelchair" : g.elderly || g.warmthPriority ? "warm" : "other";
      // The same angles as the floor plan. On a phone the hall lies on its side.
      const drawn = (i / places) * 2 * Math.PI - Math.PI / 2;
      const angle = sideways ? Math.PI / 2 - drawn : drawn;
      const sway = ((i * 7) % 11) - 5;
      const path = route(door, aisle, turned(at.get(t.id)!), angle, sway).map(turned);
      const marks = [0];
      for (let k = 1; k < path.length; k++) marks.push(marks[k - 1] + Math.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
      const key = `${t.id}/${g.partyId ?? g.id}`;
      const group = groups.get(key) ?? { wave: 2, people: [] };
      group.wave = Math.min(group.wave, WAVES.indexOf(kind));
      group.people.push({ id: g.id, kind, path, marks, length: marks[marks.length - 1] });
      groups.set(key, group);
    });
  }
  // Spread each wave over the hall, so it fills everywhere at once.
  const order = [...groups.values()].map((g, i) => ({ ...g, mix: (i * 37) % 101 })).sort((a, b) => a.wave - b.wave || a.mix - b.mix);
  const all = order.flatMap((g) => g.people.map((p) => ({ ...p, wave: WAVES[g.wave] })));
  return all.map((w, i) => ({ ...w, starts: (i / Math.max(all.length - 1, 1)) * DOOR_OPEN }));
}

export function placeAt(w: Walker, walked: number): Point {
  if (walked >= w.length) return w.path[w.path.length - 1];
  let k = 1;
  while (w.marks[k] < walked) k++;
  const part = (walked - w.marks[k - 1]) / (w.marks[k] - w.marks[k - 1] || 1);
  const [a, b] = [w.path[k - 1], w.path[k]];
  return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part };
}
