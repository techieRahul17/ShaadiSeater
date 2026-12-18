import type { TableView } from "../lib/plan";

function reasons(g: TableView["guests"][number]): string[] {
  const r: string[] = [];
  if (g.elderly) r.push("elderly: warm seat");
  if (g.warmthPriority) r.push("warmth priority");
  if (g.wheelchair) r.push("wheelchair: accessible table");
  if (g.keepApart) r.push("has a keep-apart rule");
  if (g.tentative) r.push("RSVP pending");
  if (g.isNew) r.push("late RSVP, newly seated");
  if (g.moved) r.push(`moved from ${g.movedFrom}`);
  return r;
}

export function TableDetail({ table }: { table: TableView }) {
  return (
    <section className="detail" aria-label={`${table.name} details`}>
      <h3>
        {table.name} · warmth {table.warmth}/10 {table.accessible ? "· ♿ accessible" : ""}
      </h3>
      <p className="muted">
        Zone: {table.zone} · {table.guests.length} of {table.capacity} seats
      </p>
      <ul>
        {table.guests.map((g) => (
          <li key={g.id}>
            <strong>{g.name}</strong>
            {reasons(g).length > 0 && <span className="muted"> - {reasons(g).join(", ")}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
