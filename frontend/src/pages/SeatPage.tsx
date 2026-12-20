import { useEffect, useMemo, useRef, useState } from "react";
import { FloorView } from "../components/FloorView";
import { ThemeButton } from "../components/Shell";
import { Flash, Icon, Mark } from "../components/ui";
import { formatDate, getEvent, nameFromId, placeOf } from "../lib/events";
import { type GuestChip, type TableView, guestName, shortName, tableViews } from "../lib/plan";
import { type Invited, RsvpCard } from "../components/RsvpCard";
import { replyOf } from "../lib/replies";
import { go, links } from "../lib/route";
import { guestMessage, politeName, whatsappUrl } from "../lib/share";
import { type LoadedPlan, errorText, loadedPlan, refreshPlan, restorePlan } from "../lib/plans";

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

/**
 * What a guest sees after scanning the QR code: type a name, see the table.
 * A personal link from WhatsApp (?guest= or ?family=) skips the typing.
 */
export function SeatPage({ id, params }: { id: string; params: URLSearchParams }) {
  const forGuest = params.get("guest");
  const forFamily = params.get("family");
  const [current, setCurrent] = useState<LoadedPlan | null | undefined>(() => loadedPlan(id));
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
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

  const views = useMemo(() => (current ? tableViews(current.request, current.plan) : []), [current]);
  const seats = useMemo(() => views.flatMap((table) => table.guests.map((guest): Found => ({ guest, table }))), [views]);
  const family = useMemo(() => (forFamily ? seats.filter((s) => s.guest.partyId === forFamily) : []), [seats, forFamily]);
  const one = picked ?? forGuest;
  const found = one ? seats.find((s) => s.guest.id === one) : family.length === 1 ? family[0] : undefined;
  /** Who this page can answer for, with or without a seat. */
  const invited = useMemo((): Invited[] => {
    if (!current) return [];
    const parties = new Map((current.request.parties ?? []).map((p) => [p.id, p]));
    return current.request.guests
      .filter((g) => (forFamily ? g.partyId === forFamily : g.id === one))
      .map((g) => ({ id: g.id, name: guestName(g, parties), reply: replyOf(g), meal: g.meal ?? undefined }));
  }, [current, forFamily, one]);
  const expired = (forGuest || forFamily) && invited.length === 0;

  useEffect(() => {
    if (picked) heading.current?.focus();
  }, [picked]);

  const needle = fold(query.trim());
  const matches = useMemo(
    () =>
      needle.length < 2
        ? []
        : seats.filter((s) => fold(s.guest.name).includes(needle)),
    [seats, needle],
  );

  const event = getEvent(id);
  const name = event?.name ?? nameFromId(id);
  const when = event ? [event.date && formatDate(event.date), (event.venue || event.city) && placeOf(event)].filter(Boolean).join(" \u00b7 ") : "";

  function searchAgain() {
    setPicked(null);
    setQuery("");
    if (forGuest || forFamily) go(links.seat(id));
  }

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

        <div className="guest__acts">
          <a
            className="btn btn--whatsapp"
            href={whatsappUrl(guestMessage(name, id, shortName(table.name)))}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="whatsapp" /> Share with family and friends
          </a>
          {family.length > 1 && (
            <button type="button" className="btn" onClick={() => setPicked(null)}>
              See the whole family
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              searchAgain();
            }}
          >
            <Icon name="search" /> Not you? Search again
          </button>
        </div>
      </>
    );
  } else if (family.length > 0) {
    const tables = new Set(family.map((s) => s.table.id)).size;
    body = (
      <>
        <section className="guest__card" aria-labelledby="family-title">
          <h2 id="family-title">{politeName(family[0].guest.partyName ?? "Your family")}</h2>
          <p className="mut">
            {tables === 1 ? `You are all together at table ${shortName(family[0].table.name)}.` : `You are at ${tables} tables.`} Select a name to see the
            seat in the hall.
          </p>
          <ul className="guest__results">
            {family.map((s) => (
              <li key={s.guest.id}>
                <button type="button" onClick={() => setPicked(s.guest.id)}>
                  <b>{s.guest.name}</b>
                  <span className="guest__pill">{shortName(s.table.name)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="guest__acts">
          <a className="btn" href={links.seat(id)}>
            <Icon name="search" /> Find someone else
          </a>
        </div>
      </>
    );
  } else if (invited.length > 0) {
    const waiting = invited.some((p) => !p.reply);
    body = (
      <>
        <div className="guest__card">
          <h2>{waiting ? "Reply to get your seat" : "We'll miss you"}</h2>
          <p className="mut">
            {waiting ? "Tell us above if you are coming, and your table appears here." : "No seat is held for you. If your plans change, change your reply above and we'll find you one."}
          </p>
        </div>
        <div className="guest__acts">
          <button type="button" className="btn" onClick={searchAgain}>
            <Icon name="search" /> Find someone else
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <form
        className="guest__card guest__search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches.length === 1) setPicked(matches[0].guest.id);
        }}
      >
        {expired && <p className="guest__note">This link is for someone who no longer has a seat. Search for your name, or ask the hosts.</p>}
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
                <button type="button" onClick={() => setPicked(m.guest.id)}>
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
      <header className="top">
        <div className="top__in">
          <span className="brand">
            <Mark />
            Shaadi Seating
          </span>
          <ThemeButton />
        </div>
      </header>
      <main className="guest__main">
        <div className="guest__event">
          <h1>{name}</h1>
          {when && <p className="mut">{when}</p>}
        </div>
        {invited.length > 0 && (
          <RsvpCard
            key={forFamily ?? one}
            eventId={id}
            people={invited}
            onSaved={async () => {
              await refreshPlan(id);
              setCurrent(loadedPlan(id));
            }}
          />
        )}
        {body}
      </main>
    </div>
  );
}
