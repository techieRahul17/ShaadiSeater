import type { Guest, Meal, Party, Rsvp } from "../api/types";

export const MAX_GUESTS = 2000;

/** Every column the upload understands, in the order the template uses. */
export const COLUMNS = [
  { name: "name", required: true, values: "Text. Leave empty for an unnamed plus-one." },
  { name: "family", required: false, values: "Same text means same family" },
  { name: "keep_together", required: false, values: "yes or no (empty means yes)" },
  { name: "elderly", required: false, values: "yes or no" },
  { name: "wheelchair", required: false, values: "yes or no" },
  { name: "warmth_priority", required: false, values: "yes or no" },
  { name: "keep_apart", required: false, values: "Names, separated by ;" },
  { name: "rsvp", required: false, values: "yes, pending or no (empty means pending)" },
  { name: "meal", required: false, values: "veg, jain or nonveg" },
] as const;

type Column = (typeof COLUMNS)[number]["name"];

export interface GuestList {
  guests: Guest[];
  parties: Party[];
  /** Anything that must be fixed in the file before the list can be used. */
  problems: string[];
}

const ALIASES: Record<string, Column> = {
  guest: "name",
  guest_name: "name",
  full_name: "name",
  party: "family",
  family_name: "family",
  sit_together: "keep_together",
  elder: "elderly",
  warm_seat: "warmth_priority",
  warmth: "warmth_priority",
  reply: "rsvp",
  food: "meal",
  diet: "meal",
  meal_preference: "meal",
};

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0", ""]);
const REPLIES: Record<string, Rsvp> = {
  yes: "yes",
  y: "yes",
  coming: "yes",
  attending: "yes",
  accepted: "yes",
  no: "no",
  n: "no",
  declined: "no",
  "not coming": "no",
  pending: "pending",
  maybe: "pending",
  "": "pending",
};

const FOOD: Record<string, Meal> = {
  veg: "veg",
  v: "veg",
  vegetarian: "veg",
  jain: "jain",
  j: "jain",
  nonveg: "nonveg",
  nv: "nonveg",
  nonvegetarian: "nonveg",
};

const key = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

interface Row {
  line: number;
  cells: string[];
}

/** Split CSV text into rows, honouring quotes, and remember the line each row starts on. */
export function parseCsv(text: string, delimiter = ","): Row[] {
  const rows: Row[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startedOn = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: startedOn, cells });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else {
        if (c === "\n") line++;
        cell += c;
      }
    } else if (c === '"' && !cell.trim()) {
      cell = "";
      quoted = true;
    } else if (c === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
      startedOn = line;
    } else cell += c;
  }
  endRow();
  return rows;
}

/** Excel writes ; or tabs in some regions, so use whichever separator the header row uses. */
function delimiterOf(text: string): string {
  const header = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const count = (d: string) => header.split(d).length;
  return [",", ";", "\t"].reduce((best, d) => (count(d) > count(best) ? d : best));
}

function idMaker(prefix: string, width: number, taken: Iterable<string>) {
  const used = new Set(taken);
  let n = 0;
  return () => {
    let id: string;
    do id = `${prefix}${String(++n).padStart(width, "0")}`;
    while (used.has(id));
    return id;
  };
}

/**
 * Turn an uploaded CSV into guests and families.
 * Pass the event's current list when adding to it, so ids stay unique, families are joined and
 * keep-apart names can refer to people already invited.
 */
export function readGuestList(
  text: string,
  existing: { guests: Guest[]; parties?: Party[] } = { guests: [] },
): GuestList {
  const result: GuestList = { guests: [], parties: [], problems: [] };
  const { guests, parties, problems } = result;
  if (text.startsWith("PK")) {
    problems.push("This is an Excel workbook. In Excel, choose Save As, pick CSV, then upload that file.");
    return result;
  }
  const clean = text.replace(/^\uFEFF/, "");
  const [header, ...rows] = parseCsv(clean, delimiterOf(clean));
  if (!header) {
    problems.push("The file is empty.");
    return result;
  }
  const columns = header.cells.map((c) => {
    const name = key(c).replace(/[ -]/g, "_");
    return ALIASES[name] ?? name;
  });
  if (!columns.includes("name")) {
    problems.push('The first row must name the columns, and one of them must be "name".');
    return result;
  }
  const repeated = COLUMNS.find((c) => columns.indexOf(c.name) !== columns.lastIndexOf(c.name));
  if (repeated) {
    problems.push(`The column "${repeated.name}" appears more than once.`);
    return result;
  }
  if (rows.length === 0) problems.push("The file has column names but no guests.");
  if (rows.length + existing.guests.length > MAX_GUESTS) {
    problems.push(`An event can have up to ${MAX_GUESTS.toLocaleString("en-IN")} guests. This would make ${(rows.length + existing.guests.length).toLocaleString("en-IN")}.`);
    return result;
  }

  const nextGuest = idMaker("G", 4, existing.guests.map((g) => g.id));
  const nextParty = idMaker("P", 3, (existing.parties ?? []).map((p) => p.id));
  const known = new Map((existing.parties ?? []).map((p) => [key(p.name ?? p.id), p.id]));
  const together = new Map<string, { value: boolean; line: number }>();
  const seen = new Map<string, number>();
  const byName = new Map<string, string[]>();
  const index = (g: Guest) => g.name && byName.set(key(g.name), [...(byName.get(key(g.name)) ?? []), g.id]);
  for (const g of existing.guests) {
    index(g);
    if (g.name) seen.set(`${key(g.name)}|${g.partyId ?? ""}`, 0);
  }
  const apart: { guest: Guest; line: number; names: string[] }[] = [];

  for (const { line, cells } of rows) {
    const value = (c: Column) => (columns.includes(c) ? (cells[columns.indexOf(c)] ?? "").trim().replace(/\s+/g, " ") : "");
    const flag = (c: Column) => {
      const v = value(c).toLowerCase();
      if (!YES.has(v) && !NO.has(v)) problems.push(`Row ${line}: ${c} should be yes or no, not "${value(c)}".`);
      return YES.has(v);
    };
    const name = value("name");
    const family = value("family");

    let partyId: string | undefined;
    if (family) {
      partyId = known.get(key(family));
      if (!partyId) {
        partyId = nextParty();
        known.set(key(family), partyId);
        parties.push({ id: partyId, name: family, keepTogether: true });
      }
      const party = parties.find((p) => p.id === partyId);
      if (party && value("keep_together")) {
        const wanted = flag("keep_together");
        const before = together.get(partyId);
        if (before && before.value !== wanted) {
          problems.push(`Row ${line}: ${family} has keep_together set to both yes and no (see row ${before.line}).`);
        }
        together.set(partyId, before ?? { value: wanted, line });
        party.keepTogether = wanted;
      }
    }

    if (name) {
      const who = `${key(name)}|${partyId ?? ""}`;
      const before = seen.get(who);
      const where = family ? ` in ${family}` : "";
      if (before === 0) problems.push(`Row ${line}: ${name}${where} is already on this event's guest list.`);
      else if (before) problems.push(`Row ${line}: ${name} appears twice${where} (rows ${before} and ${line}). Delete one, or give them different names.`);
      seen.set(who, before ?? line);
    }

    const reply = REPLIES[value("rsvp").toLowerCase()];
    if (!reply) problems.push(`Row ${line}: rsvp should be yes, pending or no, not "${value("rsvp")}".`);

    // Only set what is true: smaller requests, and the API fills in the rest.
    const guest: Guest = { id: nextGuest(), rsvp: reply ?? "pending" };
    if (name) guest.name = name;
    if (partyId) guest.partyId = partyId;
    if (flag("elderly")) guest.elderly = true;
    if (flag("wheelchair")) guest.wheelchair = true;
    if (flag("warmth_priority")) guest.warmthPriority = true;
    const food = value("meal");
    const meal = FOOD[food.toLowerCase().replace(/[^a-z]/g, "")];
    if (meal) guest.meal = meal;
    else if (food) problems.push(`Row ${line}: meal should be veg, jain or nonveg, not "${food}".`);
    guests.push(guest);
    index(guest);
    const names = value("keep_apart").split(/[;|]/).map((n) => n.trim()).filter(Boolean);
    if (names.length) apart.push({ guest, line, names });
  }

  for (const { guest, line, names } of apart) {
    for (const name of names) {
      const matches = (byName.get(key(name)) ?? []).filter((id) => id !== guest.id);
      if (matches.length === 1) guest.keepApart = [...new Set([...(guest.keepApart ?? []), matches[0]])];
      else if (matches.length === 0) problems.push(`Row ${line}: keep_apart names ${name}, who isn't on the guest list.`);
      else problems.push(`Row ${line}: keep_apart names ${name}, but ${matches.length} guests have that name. Make the names different.`);
    }
  }
  return result;
}

/** Excel saves plain "CSV" in the Windows code page, so fall back to it when the bytes aren't UTF-8. */
export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function csvCell(value: string | number): string {
  let text = String(value);
  // A leading = + - or @ would run as a formula when the file is opened in Excel.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (rows: (string | number)[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

export function saveFile(name: string, content: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface GuestCounts {
  invited: number;
  coming: number;
  pending: number;
  declined: number;
  attending: number;
  elderly: number;
  warm: number;
  wheelchair: number;
  parties: number;
  together: number;
  pairs: [string, string][];
}

export function countGuests(guests: Guest[], parties: Party[] = []): GuestCounts {
  const attending = guests.filter((g) => g.rsvp !== "no");
  const pairs = new Set<string>();
  for (const g of guests) for (const other of g.keepApart ?? []) pairs.add(JSON.stringify([g.id, other].sort()));
  return {
    invited: guests.length,
    coming: guests.filter((g) => g.rsvp === "yes").length,
    pending: attending.filter((g) => g.rsvp !== "yes").length,
    declined: guests.length - attending.length,
    attending: attending.length,
    elderly: attending.filter((g) => g.elderly).length,
    warm: attending.filter((g) => g.warmthPriority).length,
    wheelchair: attending.filter((g) => g.wheelchair).length,
    parties: parties.length,
    together: parties.filter((p) => p.keepTogether).length,
    pairs: [...pairs].map((p) => JSON.parse(p) as [string, string]),
  };
}
