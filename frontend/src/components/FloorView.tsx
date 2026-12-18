import type { KeyboardEvent } from "react";
import type { MoveGroup, TableView } from "../lib/plan";
import { warmthColor } from "../lib/plan";
import { useMediaQuery } from "../lib/useMediaQuery";
import { SeatMark, seatClass } from "./Seat";

interface Props {
  tables: TableView[];
  moves?: MoveGroup[];
  selected?: string | null;
  highlightedGuest?: string | null;
  busy?: boolean;
  /** Changes with every plan, so the seating animation replays. */
  planKey?: string | number;
  /** After a re-solve, only the guests who changed are animated. */
  changesOnly?: boolean;
  onSelect?: (tableId: string) => void;
}

// Drawing units. The SVG scales to its container, so these are ratios rather than pixels.
const CLOTH = 56;
const SEAT_RING = 44;
const PITCH = 132; // distance between the two closest tables
const WALL = 46; // strip for the door and the fireplace

interface Point {
  x: number;
  y: number;
}

/** Scale the room so the closest two tables are PITCH apart and nothing overlaps. */
function layOut(tables: TableView[], sideways: boolean) {
  if (tables.length === 0) return { at: new Map<string, Point>(), width: 600, height: 400 };
  let closest = Infinity;
  tables.forEach((a, i) => {
    for (const b of tables.slice(i + 1)) {
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 0) closest = Math.min(closest, d);
    }
  });
  const scale = Number.isFinite(closest) ? PITCH / closest : 1;
  const across = (t: TableView) => (sideways ? t.y : t.x);
  const down = (t: TableView) => (sideways ? t.x : t.y);
  const minAcross = Math.min(...tables.map(across));
  const minDown = Math.min(...tables.map(down));
  const padAcross = CLOTH + (sideways ? WALL : 22);
  const padDown = CLOTH + (sideways ? 18 : WALL);
  const at = new Map<string, Point>(
    tables.map((t) => [
      t.id,
      { x: (across(t) - minAcross) * scale + padAcross, y: (down(t) - minDown) * scale + padDown },
    ]),
  );
  const points = [...at.values()];
  return {
    at,
    width: Math.max(...points.map((p) => p.x)) + padAcross,
    height: Math.max(...points.map((p) => p.y)) + padDown,
  };
}

/** Middle of a zone along the wall it sits against. */
function zoneCentre(tables: TableView[], at: Map<string, Point>, zone: string, axis: "x" | "y"): number | null {
  const along = tables.filter((t) => t.zone === zone).map((t) => at.get(t.id)![axis]);
  return along.length ? (Math.min(...along) + Math.max(...along)) / 2 : null;
}

/** Average warmth row by row, so the floor is right at the walls too, where the table glows fade out. */
function heatStops(tables: TableView[], at: Map<string, Point>, depth: number, axis: "x" | "y"): [number, string][] {
  const rows = new Map<number, number[]>();
  for (const t of tables) {
    const key = at.get(t.id)![axis];
    rows.set(key, [...(rows.get(key) ?? []), t.warmth]);
  }
  return [...rows]
    .sort(([a], [b]) => a - b)
    .map(([p, warmths]) => [p / depth, warmthColor(warmths.reduce((a, b) => a + b, 0) / warmths.length)]);
}

/** A gentle curve between two tables, stopping at the edge of each cloth. */
function journey(from: Point, to: Point): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = Math.min(70, length * 0.18);
  const mid = { x: (from.x + to.x) / 2 - (dy / length) * bend, y: (from.y + to.y) / 2 + (dx / length) * bend };
  const edge = (p: Point) => {
    const d = Math.hypot(mid.x - p.x, mid.y - p.y) || 1;
    const reach = (CLOTH + 6) / d;
    return `${(p.x + (mid.x - p.x) * reach).toFixed(1)} ${(p.y + (mid.y - p.y) * reach).toFixed(1)}`;
  };
  return `M${edge(from)}Q${mid.x.toFixed(1)} ${mid.y.toFixed(1)} ${edge(to)}`;
}

function WheelchairIcon() {
  return (
    <g className="cloth__access" transform="translate(0 21)" aria-hidden="true">
      <circle cx="-1" cy="-7" r="1.9" />
      <path d="M-1-3.5V2H4l2.5 5M-3.4-.6A5 5 0 1 0 4 5.2M-1-1h4" />
    </g>
  );
}

export function FloorView({
  tables,
  moves = [],
  selected,
  highlightedGuest,
  busy,
  planKey,
  changesOnly,
  onSelect,
}: Props) {
  // On a phone the room is turned on its side: five tables across instead of eight.
  const sideways = useMediaQuery("(max-width: 640px)");
  const { at, width, height } = layOut(tables, sideways);
  const axis = sideways ? "y" : "x";
  const door = zoneCentre(tables, at, "door", axis);
  const fire = zoneCentre(tables, at, "fireplace", axis);
  const farWall = sideways ? width : height;

  const wallLabel = (along: number, depth: number) =>
    sideways ? `translate(${depth} ${along}) rotate(-90)` : `translate(${along} ${depth})`;

  function onKey(e: KeyboardEvent, id: string) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onSelect?.(id);
  }

  return (
    <svg
      className={`floor${busy ? " floor--busy" : ""}${changesOnly ? " floor--changes" : ""}`}
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label="Floor plan"
    >
      <defs>
        <filter id="heat-blur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="46" />
        </filter>
        <marker
          id="arrive"
          viewBox="0 0 12 12"
          refX="6"
          refY="6"
          markerWidth="20"
          markerHeight="20"
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d="M2 2 10 6 2 10z" className="journey__head" />
        </marker>
        <linearGradient id="heat-base" {...(sideways ? { x2: 1, y2: 0 } : { x2: 0, y2: 1 })}>
          {heatStops(tables, at, farWall, sideways ? "x" : "y").map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>

      <rect width={width} height={height} fill="url(#heat-base)" />
      <g filter="url(#heat-blur)" className="heat">
        {tables.map((t) => {
          const p = at.get(t.id)!;
          return <circle key={t.id} cx={p.x} cy={p.y} r={PITCH} fill={warmthColor(t.warmth)} />;
        })}
      </g>

      {door !== null && (
        <g>
          <path
            className="wall__door"
            transform={sideways ? `matrix(0 1 1 0 0 ${door})` : `translate(${door} 0)`}
            d="M-84 1.5H-46M84 1.5H46M-46 0V32A32 32 0 0 0-14 1M46 0V32A32 32 0 0 1 14 1"
          />
          <text className="wall__label" transform={wallLabel(door + (sideways ? -118 : 118), 26)}>
            Door
          </text>
        </g>
      )}
      {fire !== null && (
        <g>
          <rect
            className="wall__hearth"
            {...(sideways
              ? { x: farWall - 9, y: fire - 150, width: 9, height: 300 }
              : { x: fire - 150, y: farWall - 9, width: 300, height: 9 })}
          />
          <text className="wall__label wall__label--fire" transform={wallLabel(fire, farWall - 18)}>
            Fireplace
          </text>
        </g>
      )}

      {tables.map((t) => {
        const p = at.get(t.id)!;
        const places = Math.max(t.capacity, t.guests.length);
        return (
          <g
            key={t.id}
            className={`table${selected === t.id ? " table--selected" : ""}`}
            transform={`translate(${p.x} ${p.y})`}
            role="button"
            tabIndex={0}
            aria-label={`${t.name}, ${t.guests.length} of ${t.capacity} seats filled, warmth ${t.warmth} of 10${t.accessible ? ", wheelchair accessible" : ""}`}
            aria-pressed={selected === t.id}
            data-testid={`table-${t.id}`}
            onClick={() => onSelect?.(t.id)}
            onKeyDown={(e) => onKey(e, t.id)}
          >
            <circle className="cloth__shadow" r={CLOTH} cy={4} />
            <circle className="cloth" r={CLOTH} />
            <text className="cloth__name" y={t.accessible ? -8 : 4}>
              {t.name.replace(/^Table /, "")}
            </text>
            <text className="cloth__count" y={t.accessible ? 6 : 19}>
              {t.guests.length}/{t.capacity}
            </text>
            {t.accessible && <WheelchairIcon />}
            <g key={planKey}>
              {Array.from({ length: places }, (_, i) => {
                const angle = (i / places) * 2 * Math.PI - Math.PI / 2;
                const spot = `translate(${(Math.cos(angle) * SEAT_RING).toFixed(2)} ${(Math.sin(angle) * SEAT_RING).toFixed(2)})`;
                const g = t.guests[i];
                if (!g) return <circle key={`empty-${i}`} className="seat-empty" r={3} transform={spot} />;
                // A full plan fills the room outwards from the fire; a re-solve waits for the paths to be drawn.
                const delay = changesOnly ? 700 + i * 25 : (10 - t.warmth) * 70 + i * 14;
                return (
                  <g key={g.id} transform={spot}>
                    <g
                      className={`${seatClass(g)}${highlightedGuest === g.id ? " seat--found" : ""}`}
                      style={{ animationDelay: `${delay}ms` }}
                      data-testid={`seat-${g.id}`}
                    >
                      <title>{g.name}</title>
                      <SeatMark guest={g} />
                    </g>
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}

      {/* Above the tables, because most journeys cross one. The dark casing keeps them visible on the cloth. */}
      <g key={`journeys-${planKey}`} className="journeys">
        {moves.map((m) => {
          const from = at.get(m.from);
          const to = at.get(m.to);
          if (!from || !to) return null;
          const d = journey(from, to);
          const width = 2 + Math.min(4, m.names.length * 0.6);
          return (
            <g key={`${m.from}-${m.to}`}>
              <path d={d} pathLength={1} className="journey journey--casing" style={{ strokeWidth: width + 4 }} />
              <path d={d} className="journey__end" markerEnd="url(#arrive)" />
              <path d={d} pathLength={1} className="journey" style={{ strokeWidth: width }} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
