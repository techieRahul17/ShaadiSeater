import type { TableView } from "../lib/plan";
import { warmthColor } from "../lib/plan";

interface Props {
  tables: TableView[];
  selected?: string | null;
  onSelect?: (tableId: string) => void;
}

const SCALE = 46; // px per metre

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
  const width = Math.max(...tables.map((t) => t.x), 0) * SCALE + 2 * SCALE + 40;
  const height = Math.max(...tables.map((t) => t.y), 0) * SCALE + 2 * SCALE + 40;
  return (
    <div className="floor" style={{ width, height }} aria-label="Floor plan">
      <div className="floor__door">Door · draught zone</div>
      <div className="floor__fire">Fireplace</div>
      {tables.map((t) => {
        const full = t.guests.length >= t.capacity;
        return (
          <button
            key={t.id}
            type="button"
            className={`table${selected === t.id ? " table--selected" : ""}${t.zone === "door" ? " table--door" : ""}`}
            style={{ left: t.x * SCALE, top: t.y * SCALE + 24, background: warmthColor(t.warmth) }}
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
