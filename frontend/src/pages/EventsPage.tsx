import { useState } from "react";
import { Shell } from "../components/Shell";
import { Alert, Facts, Flash, Icon, Modal, PageHeader, Panel, Status } from "../components/ui";
import { type StoredEvent, formatDate, placeOf, removeEvent, requestOf, useEvents, withRules } from "../lib/events";
import { links } from "../lib/route";

const number = (n: number) => n.toLocaleString("en-IN");

function describe(event: StoredEvent) {
  const request = withRules(requestOf(event), event.id, event.rules);
  const attending = request.guests.filter((g) => g.rsvp !== "no").length;
  const seats = request.tables.reduce((n, t) => n + t.capacity, 0);
  return {
    event,
    attending,
    seats,
    invited: request.guests.length,
    tables: request.tables.length,
    short: Math.max(0, attending - seats),
  };
}

type Row = ReturnType<typeof describe>;

function savedAt(at?: number): string {
  if (!at) return "Not saved yet";
  const d = new Date(at);
  if (d.toDateString() !== new Date().toDateString()) return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

function EventStatus({ row: { event, short } }: { row: Row }) {
  if (short || (event.blocked && !event.saved)) {
    return (
      <Status tone="error" icon="error">
        {short ? `${number(short)} ${short === 1 ? "seat" : "seats"} short` : event.blocked}
      </Status>
    );
  }
  return event.saved ? (
    <Status tone="ok" icon="ok">
      Plan ready, version {event.saved.version}
    </Status>
  ) : (
    <Status tone="quiet" icon="clock">
      Not seated yet
    </Status>
  );
}

export function EventsPage() {
  const events = useEvents();
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<StoredEvent | null>(null);
  const rows = events.map(describe);
  const needle = query.trim().toLocaleLowerCase();
  const shown = rows.filter((r) => `${r.event.name} ${placeOf(r.event)}`.toLocaleLowerCase().includes(needle));
  const stuck = rows.filter((r) => r.short || (r.event.blocked && !r.event.saved));
  const demo = events.find((e) => e.sample && !e.saved);
  const first = stuck[0];

  return (
    <Shell crumbs={[{ label: "Events" }]}>
      <PageHeader
        title="Events"
        actions={
          <a className="btn btn--primary" href={links.create}>
            <Icon name="add" /> Create event
          </a>
        }
      >
        Seat hundreds of guests in seconds: elders in the warm, wheelchairs at tables they can reach, and feuding uncles apart.
      </PageHeader>

      {first && (
        <Flash
          tone="error"
          title={`${first.event.name} can't be seated yet.`}
          action={
            <a className="btn btn--white" href={first.event.hall ? links.edit(first.event.id) : links.plan(first.event.id)}>
              Fix it
            </a>
          }
        >
          {first.short
            ? `${number(first.attending)} guests are attending, but the hall has ${number(first.seats)} seats.`
            : `${first.event.blocked}.`}
        </Flash>
      )}

      {demo && (
        <Alert tone="info" title="New here? Start with the demo wedding.">
          <p>
            400 invitations, 40 tables, and a fireplace at one end of the hall. <a href={links.plan(demo.id)}>Open the demo wedding</a>
          </p>
        </Alert>
      )}

      <Panel title="Overview">
        <Facts
          items={[
            ["Events", number(events.length)],
            ["Guests attending", number(rows.reduce((n, r) => n + r.attending, 0))],
            ["Plans ready", number(rows.filter((r) => r.event.saved && !r.short).length)],
            [
              "Needs attention",
              stuck.length ? (
                <Status tone="error" icon="error">
                  {stuck.length} {stuck.length === 1 ? "event" : "events"}
                </Status>
              ) : (
                <Status tone="ok" icon="ok">
                  Nothing
                </Status>
              ),
            ],
          ]}
        />
      </Panel>

      <Panel
        title="Your events"
        count={events.length}
        description="This list is kept in your browser. Seating plans are saved on AWS, so the link to a seated event opens on any device."
      >
        <div className="finder finder--wide">
          <label className="sr-only" htmlFor="find-event">
            Find an event
          </label>
          <Icon name="search" />
          <input
            className="in"
            id="find-event"
            type="search"
            placeholder="Find an event"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="scroll">
          <table className="list list--stack">
            <thead>
              <tr>
                <th scope="col">Event</th>
                <th scope="col">Date</th>
                <th scope="col">Venue</th>
                <th scope="col">Guests</th>
                <th scope="col">Tables</th>
                <th scope="col">Status</th>
                <th scope="col">Last saved</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.event.id}>
                  <th scope="row">
                    <a href={links.plan(r.event.id)}>{r.event.name}</a>
                  </th>
                  <td data-label="Date">{formatDate(r.event.date)}</td>
                  <td data-label="Venue">{placeOf(r.event)}</td>
                  <td data-label="Guests">
                    {number(r.attending)} of {number(r.invited)}
                  </td>
                  <td data-label="Tables">
                    {number(r.tables)}, {number(r.seats)} seats
                  </td>
                  <td data-label="Status">
                    <EventStatus row={r} />
                  </td>
                  <td data-label="Last saved">{savedAt(r.event.saved?.at)}</td>
                  <td>
                    {r.event.sample ? (
                      <span className="badge badge--grey">Demo</span>
                    ) : (
                      <button type="button" className="link" aria-label={`Remove ${r.event.name}`} onClick={() => setRemoving(r.event)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="mut pad">No event matches "{query.trim()}".</p>}
        </div>
      </Panel>

      {removing && (
        <Modal
          title={`Remove ${removing.name}?`}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button type="button" className="btn btn--quiet" onClick={() => setRemoving(null)}>
                Keep it
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  removeEvent(removing.id);
                  setRemoving(null);
                }}
              >
                Remove event
              </button>
            </>
          }
        >
          <p>
            The event and its guest list disappear from this browser.
            {removing.saved && " The saved plan stays on AWS and still opens for anyone who has its link."}
          </p>
        </Modal>
      )}
    </Shell>
  );
}
