import type { GuestChip, TableView } from "../lib/plan";
import { SeatKey } from "./Seat";

const ZONES: Record<string, string> = {
  door: "by the door",
  fireplace: "by the fireplace",
  stage: "by the stage",
  hall: "in the main hall",
};

function reasons(g: GuestChip, tableName: (id: string) => string): string {
  const r: string[] = [];
  if (g.elderly) r.push("elder, needs a warm seat");
  else if (g.warmthPriority) r.push("needs a warm seat");
  if (g.wheelchair) r.push("uses a wheelchair");
  if (g.keepApart) r.push("kept apart from another guest");
  if (g.tentative) r.push("hasn't replied yet");
  if (g.isNew) r.push("just added");
  if (g.moved) r.push(`moved from ${tableName(g.movedFrom ?? "")}`);
  const text = r.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface Props {
  table: TableView;
  highlightedGuest?: string | null;
  tableName?: (id: string) => string;
  onClose?: () => void;
}

export function TableDetail({ table, highlightedGuest, tableName = (id) => id, onClose }: Props) {
  const families = new Map<string, GuestChip[]>();
  for (const g of table.guests) {
    const key = g.partyName ?? "Guests on their own";
    families.set(key, [...(families.get(key) ?? []), g]);
  }
  const free = table.capacity - table.guests.length;

  return (
    <section className="detail" aria-label={`${table.name} details`}>
      <div className="detail__head">
        <h2>{table.name}</h2>
        {onClose && (
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      <p className="muted">
        Warmth {table.warmth} of 10, {ZONES[table.zone] ?? table.zone}
        {table.accessible && ", wheelchair accessible"}.{" "}
        {free > 0 ? `${free} ${free === 1 ? "seat" : "seats"} free.` : "Full."}
      </p>
      {[...families].map(([family, guests]) => (
        <div key={family} className="family">
          <h3>{family}</h3>
          <ul>
            {guests.map((g) => (
              <li key={g.id} className={highlightedGuest === g.id ? "is-found" : undefined}>
                <SeatKey guest={g} />
                <span>
                  {g.name}
                  {reasons(g, tableName) && <small>{reasons(g, tableName)}</small>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
