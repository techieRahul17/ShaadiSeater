import type { SolveRequest } from "../api/types";
import { type EventInfo, formatDate } from "./events";
import { type TableView, guestName, shortName } from "./plan";
import { replyOf } from "./replies";
import { type SeatFor, guestUrl } from "./route";

/** Someone to send a message to: a whole family, or one guest. */
export interface Recipient {
  key: string;
  name: string;
  /** Who they are, for the search box. */
  guests: string[];
  tables: string[];
  link: SeatFor;
  /** The last late change gave someone here a different table. */
  moved: boolean;
}

/** "Sharma family (groom's grandparents)" is a note for the planner, not for the Sharmas. */
export const politeName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "") || name;

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** One message per family, and one for each guest who came alone. */
export function recipients(views: TableView[]): Recipient[] {
  const families = new Map<string, Recipient>();
  for (const table of views) {
    for (const g of table.guests) {
      const key = g.partyId ? `family:${g.partyId}` : `guest:${g.id}`;
      const r = families.get(key) ?? {
        key,
        name: politeName(g.partyId ? (g.partyName ?? g.name) : g.name),
        guests: [],
        tables: [],
        link: g.partyId ? { family: g.partyId } : { guest: g.id },
        moved: false,
      };
      r.guests.push(g.name);
      if (!r.tables.includes(shortName(table.name))) r.tables.push(shortName(table.name));
      r.moved ||= g.moved;
      families.set(key, r);
    }
  }
  for (const r of families.values()) r.tables.sort(byNumber);
  return [...families.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** One guest out of a family, for when only they should get the link. */
export function oneGuest(views: TableView[], id: string): Recipient | undefined {
  for (const t of views) {
    const g = t.guests.find((x) => x.id === id);
    if (g) return { key: `guest:${id}`, name: g.name, guests: [g.name], tables: [shortName(t.name)], link: { guest: id }, moved: g.moved };
  }
}

export interface Asked extends Recipient {
  waiting: number;
  coming: number;
  notComing: number;
}

/** Families to ask "are you coming?", those still to answer first. Families the planner already settled are left out. */
export function toAsk(list: SolveRequest): Asked[] {
  const parties = new Map((list.parties ?? []).map((p) => [p.id, p]));
  const families = new Map<string, Asked & { replied: boolean }>();
  for (const g of list.guests) {
    const party = g.partyId ? parties.get(g.partyId) : undefined;
    const key = g.partyId ? `family:${g.partyId}` : `guest:${g.id}`;
    const name = guestName(g, parties);
    const r = families.get(key) ?? {
      key,
      name: politeName(party?.name ?? name),
      guests: [],
      tables: [],
      link: g.partyId ? { family: g.partyId } : { guest: g.id },
      moved: false,
      waiting: 0,
      coming: 0,
      notComing: 0,
      replied: false,
    };
    r.guests.push(name);
    const said = replyOf(g) ?? (g.rsvp === "no" ? "no" : undefined);
    if (said === "yes") r.coming += 1;
    else if (said === "no") r.notComing += 1;
    else r.waiting += 1;
    r.replied ||= !!g.replied;
    families.set(key, r);
  }
  return [...families.values()]
    .filter((r) => r.waiting > 0 || r.replied)
    .sort((a, b) => Number(b.waiting > 0) - Number(a.waiting > 0) || a.name.localeCompare(b.name));
}

/** "Ravi Agarwal and 2 more", because several families can share a name. */
export function whoIsIn(to: Recipient): string {
  const host = to.guests.find((n) => !n.startsWith("Guest of "));
  if (!host) return `${to.guests.length} ${to.guests.length === 1 ? "guest" : "guests"}`;
  return to.guests.length === 1 ? host : `${host} and ${to.guests.length - 1} more`;
}

type Details = Pick<EventInfo, "name" | "date" | "venue" | "city"> & Partial<Pick<EventInfo, "type" | "time">>;

/** WhatsApp shows text between asterisks in bold, so a name must not bring its own. */
const bold = (text: string) => `*${text.replace(/\*/g, "").trim()}*`;

/** "19:00" as people say it: 7:00 pm. */
export function clockTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** What, when and where, one to a line. Anything the event doesn't have is left out. */
function occasion(event: Details): string {
  const when = [event.date && formatDate(event.date), event.time && `${clockTime(event.time)} onwards`].filter(Boolean).join(", ");
  const where = [event.venue, event.city].filter(Boolean).join(", ");
  return [`\u2728 ${bold(event.name)}`, event.date && `\u{1F4C5} ${when}`, where && `\u{1F4CD} ${where}`].filter(Boolean).join("\n");
}

const INVITATIONS: Record<string, [invite: string, close: string]> = {
  Wedding: [
    "Together with our families, we joyfully invite you to celebrate this special day with us.",
    "Your presence and blessings will make our day complete. \u{1F338}",
  ],
  "Sangeet or mehndi": [
    "Join us for an evening of music, dance and henna! It won't be the same without you.",
    "Bring your best moves. We can't wait to celebrate with you! \u{1F3B6}",
  ],
  Reception: [
    "With great joy, we invite you to our reception, for an evening of good food and good company.",
    "Your presence and blessings will mean the world to us. \u{1F338}",
  ],
};
const ANY_EVENT: [string, string] = ["We would be delighted to have you with us.", "We look forward to welcoming you. \u{1F338}"];

const hello = (name: string) => `\u{1F64F} Namaste ${bold(politeName(name))},`;

/** The message itself never names a table: the link does, so an old message can't send anyone to the wrong one. */
export function messageFor(event: Details, id: string, to: Recipient): string {
  const seats = to.guests.length > 1 ? "seats are" : "seat is";
  return [
    hello(to.name),
    to.moved
      ? "There has been a small change to the seating, and we want you to find the right table."
      : `Your ${seats} ready, and we can't wait to celebrate with you!`,
    occasion(event),
    `${bold(to.moved ? "See your new table here:" : "Find your table here:")}\n${guestUrl(id, to.link)}`,
    "Please keep this link handy. It always shows your latest table. \u{1F338}",
  ].join("\n\n");
}

/** An invitation. The same link asks for the answer first, then shows the seats. */
export function askMessage(event: Details, id: string, to: Recipient, again = false): string {
  const [invite, close] = INVITATIONS[event.type ?? ""] ?? ANY_EVENT;
  return [
    hello(to.name),
    again ? "A gentle reminder: we would love to know if you can join us." : invite,
    occasion(event),
    `\u{1F48C} ${bold(to.guests.length > 1 ? "Who will be joining us?" : "Will you join us?")}\nPlease reply here, it takes only a few seconds:\n${guestUrl(id, to.link)}`,
    close,
  ].join("\n\n");
}

/** For a family group: the page where everyone types their own name. */
export const groupMessage = (event: Details, id: string) =>
  [
    "\u{1F64F} Namaste everyone,",
    "The seating is ready, and we can't wait to celebrate with you!",
    occasion(event),
    `${bold("Type your name to find your table:")}\n${guestUrl(id)}`,
    "The link always shows the latest plan. See you there! \u{1F338}",
  ].join("\n\n");

/** What a guest sends on to relatives and friends. */
export const guestMessage = (eventName: string, id: string, table: string) =>
  [`\u{1F389} I'm at ${bold(`table ${table}`)} at ${bold(eventName)}!`, `Find your own seat here:\n${guestUrl(id)}`].join("\n\n");

/**
 * Opens WhatsApp with the message written. The sender picks the chat and presses send.
 * The shorter wa.me address replaces every emoji with a question mark on its way here.
 */
export const whatsappUrl = (message: string) => `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;

// Version 1 kept plan versions. A reply also makes a new version, so tables are compared instead.
const storageKey = (id: string) => `shaadi-seating.shared.v2.${id}`;

/** Messages opened in WhatsApp from this browser. Seats: the tables they had then. Questions: "asked". */
export type Shared = Record<string, string>;

export function sharedSoFar(id: string): Shared {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(id)) ?? "{}");
    return stored && typeof stored === "object" ? (stored as Shared) : {};
  } catch {
    return {};
  }
}

export function rememberShared(id: string, shared: Shared) {
  try {
    localStorage.setItem(storageKey(id), JSON.stringify(shared));
  } catch {
    // Storage is blocked or full. The ticks last until the dialog closes.
  }
}

export const tablesOf = (to: Recipient) => to.tables.join(",");

/** A family needs telling again only if their tables are not the ones they were sent. */
export const isShared = (to: Recipient, shared: Shared) => shared[to.key] === tablesOf(to);

/** Their table changed: in the last late change, or since their message went out. */
export const hasNewTable = (to: Recipient, shared: Shared) => (to.key in shared ? !isShared(to, shared) : to.moved);
