import type { Guest, Meal, Party } from "../api/types";
import { type GuestList, readGuestList } from "./guestList";

export interface Person {
  name: string;
  elderly: boolean;
  warm: boolean;
  wheelchair: boolean;
  meal: Meal | "";
  coming: boolean;
  /** Names, separated by ; as in the file. */
  apart: string;
}

/** One family, as typed into the form. */
export interface Draft {
  family: string;
  together: boolean;
  people: Person[];
  /** Plus-ones whose names aren't known yet. */
  extra: number;
}

export const MAX_EXTRA = 20;

export const newPerson = (): Person => ({ name: "", elderly: false, warm: false, wheelchair: false, meal: "", coming: true, apart: "" });
export const newDraft = (): Draft => ({ family: "", together: true, people: [newPerson()], extra: 0 });

interface Existing {
  guests: Guest[];
  parties?: Party[];
}

export interface FamilyOption {
  id: string;
  /** What to type to mean this family. Names someone in it when families share a name. */
  label: string;
  who: string;
}

const key = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

export function familyOptions({ guests, parties = [] }: Existing): FamilyOption[] {
  const members = new Map<string, Guest[]>();
  for (const g of guests) if (g.partyId) members.set(g.partyId, [...(members.get(g.partyId) ?? []), g]);
  const shared = new Map<string, number>();
  for (const p of parties) shared.set(key(p.name ?? p.id), (shared.get(key(p.name ?? p.id)) ?? 0) + 1);
  const used = new Set<string>();
  return parties.map((p) => {
    const people = members.get(p.id) ?? [];
    const first = people.find((g) => g.name)?.name ?? "unnamed guests";
    const who = people.length > 1 ? `${first} and ${people.length - 1} more` : first;
    const name = p.name ?? p.id;
    let label = shared.get(key(name))! > 1 ? `${name} (${who})` : name;
    if (used.has(key(label))) label = `${label} ${p.id}`;
    used.add(key(label));
    return { id: p.id, label, who };
  });
}

export const optionFor = (family: string, options: FamilyOption[]) => options.find((o) => key(o.label) === key(family));

const isBlank = (p: Person) => !p.name.trim() && !p.elderly && !p.warm && !p.wheelchair && !p.meal && !p.apart.trim();

/** Something has been typed that would be lost. */
export const isStarted = (d: Draft) => !!d.family.trim() || d.extra > 0 || d.people.some((p) => !isBlank(p));

export const countOf = (d: Draft) => d.people.filter((p) => p.name.trim()).length + d.extra;

/** The file reader talks about rows and columns. A form has neither. */
const inWords = (problem: string) =>
  problem
    .replace(/^Row \d+: /, "")
    .replace(/ \(rows \d+ and \d+\)\. Delete one/, ". Remove one")
    .replace(/^keep_apart names (.+), who isn't on the guest list\.$/, "Keep apart: $1 isn't on the guest list.")
    .replace(/^keep_apart names (.+), but (\d+) guests have that name\..*$/, "Keep apart: $2 guests are called $1, so it isn't clear who you mean.");

/** Check the form with the same reader as the file, so both follow the same rules. */
export function readFamily(draft: Draft, existing: Existing = { guests: [] }): GuestList {
  const nothing = (problem: string): GuestList => ({ guests: [], parties: [], problems: [problem] });
  const people = draft.people.filter((p) => !isBlank(p));
  if (people.some((p) => !p.name.trim())) return nothing("Give each person a name, or remove their row.");
  if (people.length + draft.extra === 0) return nothing("Type at least one name.");
  if (draft.extra > 0 && !draft.family.trim()) return nothing("Give the family a name, so its unnamed guests can be told apart.");

  const flag = (on: boolean) => (on ? "yes" : "no");
  const family = draft.family;
  const rows = [
    ["name", "family", "keep_together", "elderly", "wheelchair", "warmth_priority", "keep_apart", "rsvp", "meal"],
    ...people.map((p) => [p.name, family, flag(draft.together), flag(p.elderly), flag(p.wheelchair), flag(p.warm), p.apart, p.coming ? "yes" : "pending", p.meal]),
    ...Array.from({ length: draft.extra }, () => ["", family, flag(draft.together), "no", "no", "no", "", "pending", ""]),
  ];
  const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n");
  const labels = new Map(familyOptions(existing).map((o) => [o.id, o.label]));
  const list = readGuestList(csv, { guests: existing.guests, parties: existing.parties?.map((p) => ({ ...p, name: labels.get(p.id) })) });
  return { ...list, problems: [...new Set(list.problems.map(inWords))] };
}

/** Take one guest off the list, along with anything that refers to them. */
export function withoutGuest(list: { guests: Guest[]; parties: Party[] }, id: string): { guests: Guest[]; parties: Party[] } {
  const guests = list.guests
    .filter((g) => g.id !== id)
    .map((g) => {
      if (!g.keepApart?.includes(id)) return g;
      const { keepApart, ...rest } = g;
      const left = keepApart.filter((other) => other !== id);
      return left.length ? { ...rest, keepApart: left } : rest;
    });
  const families = new Set(guests.map((g) => g.partyId));
  return { guests, parties: list.parties.filter((p) => families.has(p.id)) };
}
