import { useMemo, useState } from "react";
import type { SolveRequest } from "../api/types";
import type { StoredEvent } from "../lib/events";
import type { TableView } from "../lib/plan";
import { guestUrl, servedLocally } from "../lib/route";
import {
  type Asked,
  type Recipient,
  askMessage,
  groupMessage,
  hasNewTable,
  isShared,
  messageFor,
  oneGuest,
  recipients,
  rememberShared,
  sharedSoFar,
  tablesOf,
  toAsk,
  whatsappUrl,
  whoIsIn,
} from "../lib/share";
import { Alert, Icon, Modal } from "./ui";

export type ShareMode = "ask" | "seats";

interface Props {
  event: StoredEvent;
  /** The planner's own guest list, with everyone's replies. */
  list: SolveRequest;
  views: TableView[];
  mode: ShareMode;
  onClose: () => void;
}

const askKey = (r: Recipient) => `ask:${r.key}`;

/** Ask every family whether they are coming, then send each one its own seats. */
export function ShareDialog({ event, list, views, mode: first, onClose }: Props) {
  const [mode, setMode] = useState(first);
  const [shared, setShared] = useState(() => sharedSoFar(event.id));
  const [query, setQuery] = useState("");
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const asking = mode === "ask";

  const asked = useMemo(() => toAsk(list), [list]);
  const seated = useMemo(() => recipients(views), [views]);
  const all: (Recipient | Asked)[] = asking ? asked : seated;

  const isNew = (r: Recipient) => !asking && hasNewTable(r, shared);
  const isOpened = (r: Recipient) => (asking ? askKey(r) in shared : isShared(r, shared));
  // Asking is finished when they answer. Sending is finished when the message has gone out.
  const isDone = (r: Recipient | Asked) => ("waiting" in r ? r.waiting === 0 : isOpened(r));

  const done = all.filter(isDone).length;
  const moved = asking ? 0 : all.filter(isNew).length;
  const needle = query.trim().toLocaleLowerCase();
  const has = (text: string) => text.toLocaleLowerCase().includes(needle);
  const rows = all.filter((r) => !needle || has(r.name) || r.guests.some(has));
  if (!asking) {
    rows.sort((a, b) => Number(isNew(b)) - Number(isNew(a)));
    // A name search also offers that one person, not only their family.
    if (needle.length >= 2) {
      rows.push(
        ...views.flatMap((t) => t.guests.filter((g) => g.partyId && !g.name.startsWith("Guest of ") && has(g.name)).map((g) => oneGuest(views, g.id)!)),
      );
    }
  }
  const shown = onlyLeft ? rows.filter((r) => !isDone(r)) : rows;

  function opened(r: Recipient) {
    const next = { ...shared, ...(asking ? { [askKey(r)]: "asked" } : { [r.key]: tablesOf(r) }) };
    setShared(next);
    rememberShared(event.id, next);
  }

  async function copy(r: Recipient) {
    try {
      await navigator.clipboard.writeText(guestUrl(event.id, r.link));
      setCopied(r.key);
    } catch {
      setCopied(null);
    }
  }

  function status(r: Recipient | Asked): string {
    if ("waiting" in r) {
      if (r.waiting === 0) return `${r.coming} coming, ${r.notComing} not coming`;
      return `${whoIsIn(r)}. ${r.waiting === r.guests.length ? "No reply yet" : `${r.waiting} still to reply`}${isOpened(r) ? ", asked" : ""}`;
    }
    return `${"family" in r.link ? `${whoIsIn(r)}, ` : ""}${r.tables.length === 1 ? "table" : "tables"} ${r.tables.join(", ")}${isOpened(r) ? ". Opened in WhatsApp" : ""}`;
  }

  const sample = shown[0];
  const example = sample && (asking ? askMessage(event, event.id, sample, isOpened(sample)) : messageFor(event, event.id, { ...sample, moved: isNew(sample) }));

  const choose = (next: ShareMode) => {
    setMode(next);
    setOnlyLeft(false);
  };

  return (
    <Modal
      title="WhatsApp"
      onClose={onClose}
      footer={
        !asking && (
          <a className="btn btn--whatsapp" href={whatsappUrl(groupMessage(event, event.id))} target="_blank" rel="noreferrer">
            <Icon name="whatsapp" /> Send one link to a group
          </a>
        )
      }
    >
      <div className="tabs" role="group" aria-label="What to send">
        <button type="button" aria-pressed={asking} onClick={() => choose("ask")}>
          Ask who's coming
        </button>
        <button type="button" aria-pressed={!asking} onClick={() => choose("seats")}>
          Send seats
        </button>
      </div>
      <p className="mut">
        {asking
          ? "Families answer on their own link. Each answer updates the seating by itself, and a cancelled seat is freed without moving anyone else."
          : "Each link opens straight on that family's seats, with nothing to type."}{" "}
        WhatsApp opens with the message written: choose the chat and send.
      </p>
      {servedLocally() && (
        <Alert tone="info" title="Phones can't open these links yet">
          <p>This site is running on this computer only. Send the messages from the deployed site.</p>
        </Alert>
      )}
      {moved > 0 && (
        <Alert tone="info" title={`${moved} ${moved === 1 ? "family has" : "families have"} a new table`}>
          <p>They are first in the list, and their message says that the seating changed.</p>
        </Alert>
      )}
      <div className="share__tools">
        <div className="finder finder--wide">
          <label htmlFor="share-find">Find a family or guest</label>
          <Icon name="search" />
          <input className="in" id="share-find" type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="share__left">
          <input type="checkbox" checked={onlyLeft} onChange={(e) => setOnlyLeft(e.target.checked)} /> Only those left
        </label>
        <p className="share__count" role="status">
          <b>{done}</b> of {all.length} {asking ? "replied" : "opened"}
        </p>
      </div>
      {example && (
        <details className="more">
          <summary>See the message for {sample.name}</summary>
          <p className="bubble">
            {/* WhatsApp shows *this* in bold, and links in blue. */}
            {example.split(/(\*[^*\n]+\*|https?:\/\/\S+)/).map((part, i) =>
              i % 2 === 0 ? part : part.startsWith("*") ? <b key={i}>{part.slice(1, -1)}</b> : <span key={i}>{part}</span>,
            )}
          </p>
        </details>
      )}
      <ul className="share" aria-label="Families and guests">
        {shown.map((r) => {
          const finished = isDone(r);
          const again = isOpened(r);
          const fresh = isNew(r);
          const message = asking ? askMessage(event, event.id, r, again) : messageFor(event, event.id, { ...r, moved: fresh });
          const verb = asking ? "Ask" : "Send";
          return (
            <li key={r.key} className={finished || again ? "is-done" : undefined}>
              <span className="share__who">
                <b>{r.name}</b> {fresh && <span className="badge badge--blue">New table</span>}
                {asking && finished && <span className="badge badge--green">Replied</span>}
                <span className="mut">{status(r)}</span>
              </span>
              <button type="button" className="iconbtn" aria-label={`Copy the link for ${r.name}`} title="Copy link" onClick={() => copy(r)}>
                <Icon name={copied === r.key ? "ok" : "copy"} />
              </button>
              {!(asking && finished) && (
                <a
                  className="btn btn--whatsapp"
                  href={whatsappUrl(message)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={asking ? `${again ? "Ask again" : "Ask"} ${r.name} on WhatsApp` : `${again ? "Send again to" : "Send to"} ${r.name} on WhatsApp`}
                  onClick={() => opened(r)}
                >
                  <Icon name={again ? "ok" : "whatsapp"} /> {again ? "Again" : verb}
                </a>
              )}
            </li>
          );
        })}
        {shown.length === 0 && (
          <li className="mut">
            {needle ? "Nobody here has that name." : asking ? "Every guest has replied." : "Every family's message has been opened."}
          </li>
        )}
      </ul>
      <p className="sr-only" role="status">
        {copied && "Link copied"}
      </p>
    </Modal>
  );
}
