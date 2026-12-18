import type { TableView } from "../lib/plan";
import { warmthColor } from "../lib/plan";

interface Props {
  tables: TableView[];
  selected?: string | null;
  onSelect?: (tableId: string) => void;
}

// Keep in sync with .table in styles.css.
const TABLE_WIDTH = 112;
const TABLE_HEIGHT = 96;
const LABEL_SPACE = 40; // room for the door and fireplace labels
const ROW_SCALE = 42; // px per metre, top to bottom
const MIN_COLUMN_SCALE = 40; // px per metre, left to right; below this the floor scrolls instead of overlapping

function chipClass(g: TableView["guests"][number]): string {
  const c = ["chip"];
  if (g.elderly || g.warmthPriority) c.push("chip--warm");
  if (g.wheelchair) c.push("chip--wheel");
  if (g.keepApart) c.push("chip--apart");
  if (g.tentative) c.push("chip--tentative");
  if (g.moved) c.push("chip--moved");
  if (g.isNew) c.push("chip--new");
  return c.join(" ");
}

export function FloorView({ tables, selected, onSelect }: Props) {
  const xs = tables.map((t) => t.x);
  const ys = tables.map((t) => t.y);
  const minX = tables.length ? Math.min(...xs) : 0;
  const minY = tables.length ? Math.min(...ys) : 0;
  const spanX = tables.length ? Math.max(...xs) - minX : 0;
  const spanY = tables.length ? Math.max(...ys) - minY : 0;
  const height = spanY * ROW_SCALE + TABLE_HEIGHT + 2 * LABEL_SPACE;
  // Columns stretch to fill the panel, whatever its width.
  const left = (x: number) => `calc((100% - ${TABLE_WIDTH}px) * ${spanX ? (x - minX) / spanX : 0.5})`;
  return (
    <div
      className="floor"
      style={{ minWidth: spanX * MIN_COLUMN_SCALE + TABLE_WIDTH, height }}
      role="group"
      aria-label="Floor plan"
    >
      <div className="floor__door">Door · draught zone</div>
      <div className="floor__fire">Fireplace</div>
      {tables.map((t) => {
        const full = t.guests.length >= t.capacity;
        return (
          <button
            key={t.id}
            type="button"
            className={`table${selected === t.id ? " table--selected" : ""}${t.zone === "door" ? " table--door" : ""}`}
            style={{ left: left(t.x), top: (t.y - minY) * ROW_SCALE + LABEL_SPACE, background: warmthColor(t.warmth) }}
            onClick={() => onSelect?.(t.id)}
            data-testid={`table-${t.id}`}
            title={`${t.name}: warmth ${t.warmth}/10${t.accessible ? ", accessible" : ""}`}
          >
            <span className="table__head">
              {t.name.replace("Table ", "T")}
              {t.accessible && (
                <span className="table__acc" aria-label="accessible">
                  ♿
                </span>
              )}
            </span>
            <span className={`table__count${full ? " table__count--full" : ""}`}>
              {t.guests.length}/{t.capacity}
            </span>
            <span className="table__chips">
              {t.guests.map((g) => (
                <span key={g.id} className={chipClass(g)} title={g.name} data-testid={`chip-${g.id}`} />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}
