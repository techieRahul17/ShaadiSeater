import { useEffect, useMemo, useRef, useState } from "react";
import { FloorView } from "../components/FloorView";
import { Flash, Icon, Mark } from "../components/ui";
import { formatDate, getEvent, nameFromId, placeOf } from "../lib/events";
import { type GuestChip, type TableView, shortName, tableViews } from "../lib/plan";
import { type LoadedPlan, errorText, loadedPlan, restorePlan } from "../lib/plans";

const MAX_RESULTS = 8;
const ZONES: Record<string, string> = { door: "By the door", fireplace: "By the fireplace", stage: "Near the stage" };

/** Lower case without accents, so "Zoe" finds "Zoë". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase();

interface Found {
  guest: GuestChip;
  table: TableView;
}

/** What a guest sees after scanning the QR code: type a name, see the table. */
export function SeatPage({ id }: { id: string }) {
  const [current, setCurrent] = useState<LoadedPlan | null | undefined>(() => loadedPlan(id));
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  function load() {
    setError(null);
    restorePlan(id).then(
      (p) => setCurrent(p),
      (e: unknown) => setError(errorText(e)),
    );
  }

  useEffect(() => {
    // Once per event: App gives this page a new key when the event changes.
    if (current === undefined) load();
  }, [id]);

  useEffect(() => {
    if (found) heading.current?.focus();
  }, [found]);

  const views = useMemo(() => (current ? tableViews(current.request, current.plan) : []), [current]);
  const needle = fold(query.trim());
  const matches = useMemo(
    () =>
      needle.length < 2
        ? []
        : views.flatMap((table) => table.guests.filter((g) => fold(g.name).includes(needle)).map((guest) => ({ guest, table }))),
    [views, needle],
  );

  const event = getEvent(id);
  const name = event?.name ?? nameFromId(id);
  const when = event ? [event.date && formatDate(event.date), (event.venue || event.city) && placeOf(event)].filter(Boolean).join(" \u00b7 ") : "";

  let body;
  if (error) {
    body = (
      <Flash
        tone="error"
        title="The seating plan couldn't be opened."
        action={
          <button type="button" className="btn btn--white" onClick={load}>
            Try again
          </button>
        }
      >
        {error}
      </Flash>
    );
  } else if (current === undefined) {
    body = <Flash tone="info" busy title="Opening the seating plan." />;
  } else if (current === null) {
    body = (
      <div className="guest__card">
        <h2>Seating isn't ready yet</h2>
        <p className="mut">The hosts haven't published the seating plan. Please check again closer to the day.</p>
      </div>
    );
  } else if (found) {
    const { guest, table } = found;
    const mates = table.guests.filter((g) => g.id !== guest.id);
    const tags = [ZONES[table.zone], table.accessible && "Step-free table", guest.warmthPriority && table.warmth >= 7 && "A warm seat, as asked"].filter(
      (t): t is string => !!t,
    );
    body = (
      <>
        <section className="ticket" aria-labelledby="ticket-title">
          <p className="ticket__hello">Welcome, {guest.name.split(" ")[0]}</p>
          <h2 id="ticket-title" ref={heading} tabIndex={-1}>
            <span className="ticket__label">Your table</span>{" "}
            <span className="ticket__table">{shortName(table.name)}</span>
          </h2>
          {tags.length > 0 && (
            <ul className="ticket__tags">
              {tags.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </section>

        <div className="guest__card">
          <h3>Where it is</h3>
          <p className="mut">Your table is outlined, and your seat is marked.</p>
          <div className="guest__floor">
            <FloorView tables={views} selected={table.id} highlightedGuest={guest.id} look="dots" />
          </div>
        </div>

        {mates.length > 0 && (
          <div className="guest__card">
            <h3 id="mates-title">
              At your table <span className="count">({mates.length})</span>
            </h3>
            <ul className="guest__mates" aria-labelledby="mates-title">
              {mates.map((g) => (
                <li key={g.id}>{g.name}</li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          className="btn guest__again"
          onClick={() => {
            setFound(null);
            setQuery("");
          }}
        >
          <Icon name="search" /> Not you? Search again
        </button>
      </>
    );
  } else {
    body = (
      <form
        className="guest__card guest__search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches.length === 1) setFound(matches[0]);
        }}
      >
        <label htmlFor="guest-name">
          <h2>Find your seat</h2>
          <span className="mut">Type your first or last name.</span>
        </label>
        <div className="guest__input">
          <Icon name="search" />
          <input
            className="in"
            id="guest-name"
            type="search"
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="search"
            placeholder="Your name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {needle.length >= 2 && (
          <ul className="guest__results" aria-label="Matching guests">
            {matches.slice(0, MAX_RESULTS).map((m) => (
              <li key={m.guest.id}>
                <button type="button" onClick={() => setFound(m)}>
                  <span>
                    <b>{m.guest.name}</b>
                    {m.guest.partyName && <span className="mut">{m.guest.partyName}</span>}
                  </span>
                  <span className="guest__pill">{shortName(m.table.name)}</span>
                </button>
              </li>
            ))}
            {matches.length === 0 && <li className="guest__note">No guest with that name has a seat. Check the spelling, or ask at the welcome desk.</li>}
            {matches.length > MAX_RESULTS && <li className="guest__note">{matches.length - MAX_RESULTS} more. Keep typing to narrow it down.</li>}
          </ul>
        )}
      </form>
    );
  }

  return (
    <div className="guest">
      <header className="guest__top">
        <span className="brand">
          <Mark />
          Shaadi Seating
        </span>
      </header>
      <main className="guest__main">
        <div className="guest__event">
          <h1>{name}</h1>
          {when && <p className="mut">{when}</p>}
        </div>
        {body}
      </main>
    </div>
  );
}
