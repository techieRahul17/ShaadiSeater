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

type Details = Pick<EventInfo, "name" | "date" | "venue" | "city">;

/** WhatsApp shows text between asterisks in bold, so a name must not bring its own. */
const bold = (text: string) => `*${text.replace(/\*/g, "").trim()}*`;

function occasion(event: Details): string {
  const place = [event.venue, event.city].filter(Boolean).join(", ");
  return `${bold(event.name)}${event.date ? ` on ${formatDate(event.date)}` : ""}${place ? ` at ${place}` : ""}`;
}

/** The message itself never names a table: the link does, so an old message can't send anyone to the wrong one. */
export function messageFor(event: Details, id: string, to: Recipient): string {
  const family = "family" in to.link;
  return [
    `Namaste ${politeName(to.name)},`,
    to.moved
      ? `there has been a small change to the seating for ${occasion(event)}. Please check your table again:`
      : `your ${family && to.guests.length > 1 ? "seats are" : "seat is"} ready for ${occasion(event)}. Find your table here:`,
    guestUrl(id, to.link),
    "The link always shows your latest table.",
  ].join("\n\n");
}

/** The same link asks for the answer first, then shows the seats. */
export function askMessage(event: Details, id: string, to: Recipient): string {
  return [
    `Namaste ${politeName(to.name)},`,
    `are you coming to ${occasion(event)}? Please tell us ${to.guests.length > 1 ? "who will be there" : "here"}:`,
    guestUrl(id, to.link),
    "It takes a few seconds, and your seats are arranged straight away.",
  ].join("\n\n");
}

/** For a family group: the page where everyone types their own name. */
export const groupMessage = (event: Details, id: string) =>
  [`The seating for ${occasion(event)} is ready. Type your name to find your table:`, guestUrl(id), "The link always shows the latest plan."].join("\n\n");

/** What a guest sends on to relatives and friends. */
export const guestMessage = (eventName: string, id: string, table: string) =>
  [`I'm at table ${table} at ${bold(eventName)}. Find your own seat here:`, guestUrl(id)].join("\n\n");

/** Opens WhatsApp with the message written. The sender picks the chat and presses send. */
export const whatsappUrl = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`;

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
