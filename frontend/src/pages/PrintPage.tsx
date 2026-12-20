import { useEffect, useMemo, useState } from "react";
import { MealTable } from "../components/Meals";
import { MEAL_LABELS, countMeals, mealText } from "../lib/meals";
import { QrCode } from "../components/QrCode";
import { Flash } from "../components/ui";
import { fireWall } from "../components/FloorView";
import { formatDate, getEvent, placeOf } from "../lib/events";
import { type GuestChip, type IndexEntry, type TableView, seatIndex, shortName, tableViews, warmthColor } from "../lib/plan";
import { errorText, loadedPlan, restorePlan } from "../lib/plans";
import { guestUrl, links } from "../lib/route";

const CHART_ROWS = 5;
const CHART_COLUMNS = 8;
const INDEX_COLUMNS = 3;
const INDEX_ROWS = 52;
const MEAL_ROWS = 40;

const ZONES: Record<string, string> = { door: "By the door", fireplace: "By the fireplace", stage: "Near the stage" };

const chunk = <T,>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** A lighter tint of the floor plan colour, so names stay readable on paper. */
const tint = (warmth: number) => `color-mix(in srgb, ${warmthColor(warmth)} 38%, white)`;

/** Tables as they stand in the hall, row by row. Wider halls wrap at eight, the most that fits across A3. */
function hallRows(views: TableView[]): TableView[][] {
  const byRow = new Map<number, TableView[]>();
  for (const t of views) byRow.set(t.y, [...(byRow.get(t.y) ?? []), t]);
  const rows = [...byRow].sort(([a], [b]) => a - b).map(([, row]) => row.sort((a, b) => a.x - b.x));
  return rows.every((r) => r.length <= CHART_COLUMNS) ? rows : chunk(views, CHART_COLUMNS);
}

export function PrintPage({ id, params }: { id: string; params: URLSearchParams }) {
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(() => loadedPlan(id));
  useEffect(() => {
    if (current) return;
    restorePlan(id).then(
      (p) => (p ? setCurrent(p) : setError("This event has no saved plan yet.")),
      (e: unknown) => setError(errorText(e)),
    );
  }, [id, current]);

  const views = useMemo(() => (current ? tableViews(current.request, current.plan) : []), [current]);
  const index = useMemo(() => seatIndex(views), [views]);
  const back = <a href={links.plan(id)}>Back to the plan</a>;

  if (!current) {
    return (
      <div className="sheets">
        <div className="printbar">{back}</div>
        <main>
          {error ? (
            <Flash tone="error" title="There is nothing to print.">
              {error}
            </Flash>
          ) : (
            <Flash tone="info" busy title="Opening the saved plan." />
          )}
        </main>
      </div>
    );
  }

  const event = getEvent(id);
  const name = event?.name ?? "Seating plan";
  const sheets = (params.get("sheets") ?? "chart,index,cards").split(",");
  const only = params.get("table");
  const mono = params.get("ink") === "mono";
  const footer = `${name}, version ${current.plan.version}`;
  const when = [event?.date && formatDate(event.date), (event?.venue || event?.city) && placeOf(event)].filter(Boolean).join(", ");
  const rows = hallRows(views);
  const columns = Math.max(...rows.map((r) => r.length));
  const fire = fireWall(views);
  const chartPages = chunk(rows, CHART_ROWS);
  const indexPages = chunk(index, INDEX_COLUMNS * INDEX_ROWS);
  const mealPages = chunk(views.filter((t) => t.guests.length > 0), MEAL_ROWS);
  const cardTables = views.filter((t) => t.guests.length > 0 && (!only || t.id === only));

  return (
    <div className="sheets">
      <div className="printbar">
        {back}
        <p>Print at 100% with no margins, or choose Save as PDF.</p>
        <button type="button" className="btn btn--primary" onClick={() => window.print()}>
          Print
        </button>
      </div>

      {sheets.includes("chart") &&
        chartPages.map((page, p) => (
          <section key={page[0][0].id} className="sheet sheet--chart" aria-label={`Seating chart, page ${p + 1}`}>
            <header>
              <h1>Find your table</h1>
              <p>
                <b>{name}</b>
                {when || `${index.length} guests, ${views.length} tables`}
              </p>
            </header>
            {p === 0 && <p className="sheet__wall">Entrance</p>}
            <div
              className="chart"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${page.length}, minmax(0, 1fr))` }}
            >
              {page.flatMap((row, r) =>
                row.map((t, c) => (
                  <div
                    key={t.id}
                    className={t.guests.length > 12 ? "is-two-columns" : undefined}
                    style={{ gridRow: r + 1, gridColumn: c + 1, background: mono ? "white" : tint(t.warmth) }}
                  >
                    <h2>
                      {shortName(t.name)}
                      {t.accessible && <small>Step-free</small>}
                    </h2>
                    <ul>
                      {t.guests.map((g) => (
                        <li key={g.id}>{g.name}</li>
                      ))}
                    </ul>
                  </div>
                )),
              )}
            </div>
            {p === chartPages.length - 1 && fire && (
              <p className="sheet__wall" style={{ textAlign: fire === "back" ? "center" : fire }}>
                {fire === "back" ? "Fireplace" : `Fireplace on the ${fire} wall`}
              </p>
            )}
            <footer>
              <span>Printed from Shaadi Seating</span>
              <span>{chartPages.length > 1 ? `${footer}, page ${p + 1} of ${chartPages.length}` : footer}</span>
            </footer>
          </section>
        ))}

      {sheets.includes("index") &&
        indexPages.map((page, p) => (
          <section key={page[0].id} className="sheet sheet--index" aria-label={`Find your seat, page ${p + 1}`}>
            <header>
              <div>
                <h1>Find your seat</h1>
                <p>Find your name, then look for that table number.</p>
              </div>
              <p>
                <b>
                  {page[0].name.split(" ")[0]} to {page[page.length - 1].name.split(" ")[0]}
                </b>
                Page {p + 1} of {indexPages.length}
              </p>
            </header>
            <div className="index">
              {chunk(page, INDEX_ROWS).map((column) => (
                <IndexColumn key={column[0].id} entries={column} />
              ))}
            </div>
            <footer>
              <span>Two guests with the same name? The name after "with" is someone at your table.</span>
              <span>{footer}</span>
            </footer>
          </section>
        ))}

      {sheets.includes("meals") &&
        mealPages.map((page, p) => (
          <section key={page[0].id} className="sheet sheet--meals" aria-label={`Kitchen sheet, page ${p + 1}`}>
            <header>
              <div>
                <h1>Kitchen sheet</h1>
                <p>Plates for each table</p>
              </div>
              <p>
                <b>{name}</b>
                {when}
              </p>
            </header>
            <MealTable tables={page} totals={p === mealPages.length - 1 ? countMeals(views.flatMap((t) => t.guests)) : undefined} />
            <footer>
              <span>Not said: ask at the table, or plan for veg.</span>
              <span>{mealPages.length > 1 ? `${footer}, page ${p + 1} of ${mealPages.length}` : footer}</span>
            </footer>
          </section>
        ))}

      {sheets.includes("poster") && (
        <section className="sheet sheet--poster" aria-label="QR poster">
          <header>
            <div>
              <h1>Find your seat</h1>
              <p>Scan with your phone camera</p>
            </div>
            <p>
              <b>{name}</b>
              {when}
            </p>
          </header>
          <div className="poster">
            <QrCode value={guestUrl(id)} label="QR code: find your seat" className="poster__code" />
            <ol>
              <li>Point your phone camera at the code.</li>
              <li>Open the link and type your name.</li>
              <li>See your table and where it is in the hall.</li>
            </ol>
            <p className="poster__url">{guestUrl(id)}</p>
          </div>
          <footer>
            <span>No phone? The welcome desk has the full list.</span>
            <span>Always shows the latest plan</span>
          </footer>
        </section>
      )}

      {sheets.includes("cards") &&
        chunk(cardTables, 2).map((pair) => (
          <section key={pair[0].id} className="sheet sheet--cards" aria-label={`Table cards: ${pair.map((t) => t.name).join(" and ")}`}>
            {pair.map((t) => (
              <TableCard key={t.id} table={t} needs={params.get("needs") !== "0"} pending={params.get("pending") === "1"} footer={footer} />
            ))}
          </section>
        ))}
    </div>
  );
}

function IndexColumn({ entries }: { entries: IndexEntry[] }) {
  return (
    <ul>
      {entries.map((e) => (
        <li key={e.id}>
          <span>
            {e.name}
            {e.companion && <small> with {e.companion}</small>}
          </span>
          <b>{e.table}</b>
        </li>
      ))}
    </ul>
  );
}

function TableCard({ table, needs, pending, footer }: { table: TableView; needs: boolean; pending: boolean; footer: string }) {
  const families = new Map<string, GuestChip[]>();
  for (const g of table.guests) families.set(g.partyName ?? "Guests", [...(families.get(g.partyName ?? "Guests") ?? []), g]);
  // What the serving staff should know. Who is kept apart from whom stays off the printed card.
  const tags = (g: GuestChip) =>
    [
      needs && g.meal && MEAL_LABELS[g.meal],
      needs && g.elderly && "Elderly",
      needs && g.warmthPriority && "Warm seat",
      needs && g.wheelchair && "Wheelchair",
      pending && g.tentative && "No reply yet",
    ].filter((x): x is string => !!x);
  return (
    <article className={`card${table.guests.length + families.size * 2 > 17 ? " card--dense" : ""}`}>
      <div className="card__table">
        <p>Table</p>
        <h1>{shortName(table.name)}</h1>
        <p>{ZONES[table.zone] ?? "Main hall"}</p>
        <dl>
          <dt>Seats</dt>
          <dd>
            {table.guests.length} of {table.capacity}
          </dd>
          <dt>Access</dt>
          <dd>{table.accessible ? "Step-free" : "Standard"}</dd>
          {needs && table.guests.some((g) => g.meal) && (
            <>
              <dt>Meals</dt>
              <dd>{mealText(countMeals(table.guests))}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="card__guests">
        {[...families].map(([family, guests]) => (
          <section key={family}>
            <h2>{family}</h2>
            <ul>
              {guests.map((g) => (
                <li key={g.id}>
                  {g.name}
                  <span>
                    {tags(g).map((x) => (
                      <i key={x}>{x}</i>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <footer>{footer}</footer>
      </div>
    </article>
  );
}
