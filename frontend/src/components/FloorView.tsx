import { type KeyboardEvent, useId } from "react";
import type { GuestChip, MoveGroup, Need, TableView } from "../lib/plan";
import type { Grab } from "../lib/useGuestDrag";
import { hasNeed, shortName, warmthColor } from "../lib/plan";
import { useMediaQuery } from "../lib/useMediaQuery";

export type FloorStyle = "dots" | "initials" | "ring";

interface Props {
  tables: TableView[];
  moves?: MoveGroup[];
  selected?: string | null;
  highlightedGuest?: string | null;
  /** Pick out the guests with one need and fade the rest. */
  focus?: Need | null;
  look?: FloorStyle;
  busy?: boolean;
  /** Changes with every plan, so the seating animation replays. */
  planKey?: string | number;
  /** After a re-solve, only the guests who changed are animated. */
  changesOnly?: boolean;
  onSelect?: (tableId: string) => void;
  /** Lets a guest be dragged off their seat. */
  onGrab?: Grab;
  /** Someone is on their way to another table. */
  moving?: Moving | null;
  /** Only these guests have sat down so far. Everyone, unless given. */
  present?: Set<string>;
  /** Tables that can't be used any more. */
  broken?: string[];
}

export interface Moving {
  guestIds: string[];
  /** Where they sit now. */
  from?: string;
  /** The table under the pointer. */
  over: string | null;
  /** Tables they can't go to, and why. */
  offLimits: Map<string, string>;
}

// Drawing units. The SVG scales to its container, so these are ratios rather than pixels.
const CLOTH = 31;
const SEAT_RING = 46;
const REACH = 56; // everything a table draws fits in this radius
const PITCH = 124; // distance between the two closest tables
const WALL = 34; // strip for the door and the fireplace

/** Which wall the fire is on, seen with the door at the top. A fire at the back warms the whole last row. */
export function fireWall(tables: TableView[]): "back" | "left" | "right" | null {
  const fire = tables.filter((t) => t.zone === "fireplace");
  if (fire.length === 0) return null;
  const last = Math.max(...tables.map((t) => t.y));
  if (tables.every((t) => (t.y === last) === (t.zone === "fireplace"))) return "back";
  const xs = tables.map((t) => t.x);
  if (fire.every((t) => t.x === Math.min(...xs))) return "left";
  return fire.every((t) => t.x === Math.max(...xs)) ? "right" : "back";
}

interface Point {
  x: number;
  y: number;
}

/** Scale the room so the closest two tables are PITCH apart and nothing overlaps. */
export function layOut(tables: TableView[], sideways: boolean) {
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
  const wall = fireWall(tables);
  const side = REACH + (wall === "left" || wall === "right" ? WALL : 8);
  const padAcross = sideways ? REACH + WALL : side;
  const padDown = sideways ? side : REACH + WALL;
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

/** Where along the wall the door is. */
export const doorOf = (tables: TableView[], at: Map<string, Point>, sideways: boolean) => zoneCentre(tables, at, "door", sideways ? "y" : "x");

/** A gentle curve between two tables, stopping at the edge of each one. */
function journey(from: Point, to: Point): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = Math.min(70, length * 0.18);
  const mid = { x: (from.x + to.x) / 2 - (dy / length) * bend, y: (from.y + to.y) / 2 + (dx / length) * bend };
  const edge = (p: Point) => {
    const d = Math.hypot(mid.x - p.x, mid.y - p.y) || 1;
    const reach = (CLOTH + 5) / d;
    return `${(p.x + (mid.x - p.x) * reach).toFixed(1)} ${(p.y + (mid.y - p.y) * reach).toFixed(1)}`;
  };
  return `M${edge(from)}Q${mid.x.toFixed(1)} ${mid.y.toFixed(1)} ${edge(to)}`;
}

function initials(name: string): string {
  if (name.startsWith("Guest of ")) return "+1";
  const words = name.replace(/\(.*\)/, "").trim().split(/\s+/);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => [...w][0] ?? "").join("").toUpperCase();
}

function tableClass(id: string, selected: boolean, moving: Moving | null | undefined): string {
  const c = ["table"];
  if (selected) c.push("table--selected");
  if (moving && id !== moving.from) {
    c.push(moving.offLimits.has(id) ? "table--closed" : "table--open");
    if (moving.over === id) c.push("table--over");
  }
  return c.join(" ");
}

function seatClass(g: GuestChip, focus: Need | null | undefined, found: boolean, carried: boolean): string {
  const c = ["seat"];
  if (g.moved) c.push("seat--moved");
  if (g.isNew) c.push("seat--new");
  if (focus) c.push(hasNeed(g, focus) ? "seat--match" : "seat--faded");
  if (found) c.push("seat--found");
  if (carried) c.push("seat--carried");
  return c.join(" ");
}

function Seats({
  table,
  look,
  focus,
  highlightedGuest,
  changesOnly,
  onGrab,
  moving,
  present,
}: Pick<Props, "look" | "focus" | "highlightedGuest" | "changesOnly" | "onGrab" | "moving" | "present"> & { table: TableView }) {
  const places = Math.max(table.capacity, table.guests.length);
  const room = (Math.PI * SEAT_RING) / Math.max(places, 1) - 0.6;
  const r = look === "initials" ? Math.min(9.5, room) : Math.min(5, room);
  return Array.from({ length: places }, (_, i) => {
    const angle = (i / places) * 2 * Math.PI - Math.PI / 2;
    const spot = `translate(${(Math.cos(angle) * SEAT_RING).toFixed(2)} ${(Math.sin(angle) * SEAT_RING).toFixed(2)})`;
    const g = table.guests[i];
    if (!g || (present && !present.has(g.id))) return <circle key={`empty-${i}`} className="seat-empty" r={look === "initials" ? r - 1 : r} transform={spot} />;
    // A full plan fills the room outwards from the fire; a re-solve waits for the paths to be drawn.
    const delay = present ? 0 : changesOnly ? 700 + i * 25 : (10 - table.warmth) * 60 + i * 12;
    return (
      <g key={g.id} transform={spot} className={onGrab && "seat-grab"} onPointerDown={onGrab && ((e) => onGrab(e, g.id))}>
        <title>{g.name}</title>
        {onGrab && <circle className="seat-grab__area" r={Math.min(11, room + 0.5)} />}
        <g
          className={seatClass(g, focus, highlightedGuest === g.id, !!moving?.guestIds.includes(g.id))}
          style={{ animationDelay: `${delay}ms` }}
          data-testid={`seat-${g.id}`}
        >
          <circle r={r} />
          {look === "initials" && r > 6.5 && (
            <text y={r * 0.34} fontSize={r * 0.92}>
              {initials(g.name)}
            </text>
          )}
        </g>
      </g>
    );
  });
}

/** How full the table is, as an arc that closes when every seat is taken. */
function Ring({ table, changed }: { table: TableView; changed: boolean }) {
  const share = table.capacity ? Math.min(1, table.guests.length / table.capacity) : 0;
  return (
    <g transform="rotate(-90)">
      <circle className="occupancy" r={SEAT_RING - 3} />
      {share > 0 && (
        <circle
          className={`occupancy occupancy--taken${changed ? " occupancy--changed" : ""}`}
          r={SEAT_RING - 3}
          pathLength={1}
          strokeDasharray={`${share} 1`}
        />
      )}
    </g>
  );
}

export function FloorView({
  tables,
  moves = [],
  selected,
  highlightedGuest,
  focus,
  look = "dots",
  busy,
  planKey,
  changesOnly,
  onSelect,
  onGrab,
  moving,
  present,
  broken,
}: Props) {
  const arrow = useId();
  // On a phone the room is turned on its side, so the tables stay large enough to tap.
  const sideways = useMediaQuery("(max-width: 640px)");
  const { at, width, height } = layOut(tables, sideways);
  const axis = sideways ? "y" : "x";
  const door = zoneCentre(tables, at, "door", axis);
  const fireAt = fireWall(tables);
  // Turning the room on its side swaps the walls too: the left one is then at the top.
  const upright = fireAt !== null && (fireAt === "back") === sideways;
  const fire = zoneCentre(tables, at, "fireplace", upright ? "y" : "x") ?? 0;
  const fireDepth = fireAt === "left" ? 0 : upright ? width : height;
  const fireHalf = Math.min(150, fire, (upright ? height : width) - fire);

  const wallLabel = (along: number, depth: number, turned = sideways) =>
    turned ? `translate(${depth} ${along}) rotate(-90)` : `translate(${along} ${depth})`;

  function onKey(e: KeyboardEvent, id: string) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onSelect?.(id);
  }

  return (
    <svg
      className={`floor${busy ? " floor--busy" : ""}${changesOnly ? " floor--changes" : ""}`}
      viewBox={`0 0 ${width} ${height}`}
      style={{ maxWidth: width * 1.15 }}
      role="group"
      aria-label="Floor plan"
    >
      <defs>
        <marker id={arrow} viewBox="0 0 12 12" refX="7" refY="6" markerWidth="15" markerHeight="15" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M2 2 10 6 2 10z" className="journey__head" />
        </marker>
      </defs>

      {door !== null && (
        <g>
          <path
            className="wall"
            transform={sideways ? `matrix(0 1 1 0 0 ${door})` : `translate(${door} 0)`}
            d="M-150 2H-92M150 2H92"
          />
          <text className="wall__label" transform={wallLabel(door, 16)}>
            Door
          </text>
        </g>
      )}
      {fireAt && (
        <g>
          <path
            className="wall wall--fire"
            transform={upright ? `matrix(0 1 1 0 ${fireDepth} ${fire})` : `translate(${fire} ${fireDepth})`}
            d={`M${-fireHalf} ${fireAt === "left" ? 2 : -2}H${fireHalf}`}
          />
          <text className="wall__label wall__label--fire" transform={wallLabel(fire, fireAt === "left" ? (upright ? 18 : 20) : fireDepth - 12, upright)}>
            Fireplace
          </text>
        </g>
      )}

      {tables.map((t) => {
        const p = at.get(t.id)!;
        return (
          <g
            key={t.id}
            className={`${tableClass(t.id, selected === t.id, moving)}${broken?.includes(t.id) ? " table--broken" : ""}`}
            data-table={t.id}
            transform={`translate(${p.x} ${p.y})`}
            // Without onSelect the plan is only a picture, so tables aren't offered as buttons.
            role={onSelect ? "button" : "img"}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={`${t.name}, ${t.guests.length} of ${t.capacity} seats filled, warmth ${t.warmth} of 10${t.accessible ? ", wheelchair accessible" : ""}${moving?.offLimits.has(t.id) ? `. Can't be chosen: ${moving.offLimits.get(t.id)}` : ""}`}
            aria-pressed={onSelect ? selected === t.id : undefined}
            aria-current={!onSelect && selected === t.id ? "location" : undefined}
            data-testid={`table-${t.id}`}
            onClick={onSelect && (() => onSelect(t.id))}
            onKeyDown={onSelect && ((e) => onKey(e, t.id))}
          >
            <circle className="table__hit" r={REACH} />
            <circle className="table__halo" r={CLOTH + 4.5} />
            <circle
              className={`cloth${t.accessible ? " cloth--step-free" : ""}`}
              r={t.accessible ? CLOTH - 1.25 : CLOTH}
              fill={warmthColor(t.warmth)}
            />
            <text className="cloth__name" y={2}>
              {shortName(t.name)}
            </text>
            <text className="cloth__count" y={16}>
              {broken?.includes(t.id) ? "Broken" : `${present ? t.guests.filter((g) => present.has(g.id)).length : t.guests.length}/${t.capacity}`}
            </text>
            <g key={planKey}>
              {look === "ring" ? (
                <Ring table={t} changed={t.guests.some((g) => g.isNew || g.moved)} />
              ) : (
                <Seats table={t} look={look} focus={focus} highlightedGuest={highlightedGuest} changesOnly={changesOnly} onGrab={onGrab} moving={moving} present={present} />
              )}
            </g>
          </g>
        );
      })}

      {/* Above the tables, because most journeys cross one. The white casing keeps them readable. */}
      <g key={`journeys-${planKey}`} className="journeys">
        {moves.map((m) => {
          const from = at.get(m.from);
          const to = at.get(m.to);
          if (!from || !to) return null;
          const d = journey(from, to);
          const line = 1.6 + Math.min(2.4, m.names.length * 0.4);
          return (
            <g key={`${m.from}-${m.to}`}>
              <path d={d} pathLength={1} className="journey journey--casing" style={{ strokeWidth: line + 3.5 }} />
              <path d={d} className="journey__end" markerEnd={`url(#${arrow})`} />
              <path d={d} pathLength={1} className="journey" style={{ strokeWidth: line }} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
