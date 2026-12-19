import { useMemo, useState } from "react";
import type { StoredEvent } from "../lib/events";
import type { TableView } from "../lib/plan";
import { guestUrl, servedLocally } from "../lib/route";
import { type Recipient, groupMessage, isShared, messageFor, oneGuest, recipients, rememberShared, sharedSoFar, whatsappUrl, whoIsIn } from "../lib/share";
import { Alert, Icon, Modal } from "./ui";

interface Props {
  event: StoredEvent;
  views: TableView[];
  version: number;
  onClose: () => void;
}

/** Send every family its own link on WhatsApp. */
export function ShareDialog({ event, views, version, onClose }: Props) {
  const all = useMemo(() => recipients(views), [views]);
  const [shared, setShared] = useState(() => sharedSoFar(event.id));
  const [query, setQuery] = useState("");
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const left = all.filter((r) => !isShared(r, shared, version));
  const moved = left.filter((r) => r.moved).length;
  const needle = query.trim().toLocaleLowerCase();
  const rows = useMemo(() => {
    const has = (text: string) => text.toLocaleLowerCase().includes(needle);
    const found = all.filter((r) => !needle || has(r.name) || r.guests.some(has));
    if (needle.length < 2) return found;
    // A name search also offers that one person, not only their family.
    const single = views.flatMap((t) => t.guests.filter((g) => g.partyId && !g.name.startsWith("Guest of ") && has(g.name)).map((g) => oneGuest(views, g.id)!));
    return [...found, ...single];
  }, [all, views, needle]);
  const shown = onlyLeft ? rows.filter((r) => !isShared(r, shared, version)) : rows;

  function opened(to: Recipient) {
    const next = { ...shared, [to.key]: version };
    setShared(next);
    rememberShared(event.id, next);
  }

  async function copy(to: Recipient) {
    try {
      await navigator.clipboard.writeText(guestUrl(event.id, to.link));
      setCopied(to.key);
    } catch {
      setCopied(null);
    }
  }

  return (
    <Modal
      title="Share on WhatsApp"
      onClose={onClose}
      footer={
        <a className="btn btn--whatsapp" href={whatsappUrl(groupMessage(event, event.id))} target="_blank" rel="noreferrer">
          <Icon name="whatsapp" /> Send one link to a group
        </a>
      }
    >
      <p className="mut">
        Each link opens straight on that family's seats, with nothing to type. WhatsApp opens with the message written: choose the chat and send.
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
          <b>{all.length - left.length}</b> of {all.length} opened
        </p>
      </div>
      <ul className="share" aria-label="Families and guests">
        {shown.map((r) => {
          const done = isShared(r, shared, version);
          return (
            <li key={r.key} className={done ? "is-done" : undefined}>
              <span className="share__who">
                <b>{r.name}</b> {r.moved && <span className="badge badge--blue">New table</span>}
                <span className="mut">
                  {"family" in r.link && `${whoIsIn(r)}, `}
                  {r.tables.length === 1 ? "table" : "tables"} {r.tables.join(", ")}
                  {done && ". Opened in WhatsApp"}
                </span>
              </span>
              <button type="button" className="iconbtn" aria-label={`Copy the link for ${r.name}`} title="Copy link" onClick={() => copy(r)}>
                <Icon name={copied === r.key ? "ok" : "copy"} />
              </button>
              <a
                className="btn btn--whatsapp"
                href={whatsappUrl(messageFor(event, event.id, r))}
                target="_blank"
                rel="noreferrer"
                aria-label={`${done ? "Send again to" : "Send to"} ${r.name} on WhatsApp`}
                onClick={() => opened(r)}
              >
                <Icon name={done ? "ok" : "whatsapp"} /> {done ? "Again" : "Send"}
              </a>
            </li>
          );
        })}
        {shown.length === 0 && <li className="mut">{needle ? "Nobody seated has that name." : "Every family's message has been opened."}</li>}
      </ul>
      <p className="sr-only" role="status">
        {copied && "Link copied"}
      </p>
    </Modal>
  );
}
