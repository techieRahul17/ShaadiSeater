import type { AssistantAction, AssistantQuestion, Guest, Party, Plan, SolveRequest, Table } from "../api/types";
import { MEAL_LABELS } from "./meals";
import { WARM_TARGET, guestName, readableMessage, shortName } from "./plan";
import type { Attempt, LoadedPlan } from "./plans";

/** What the assistant gets to see: names, tables and needs. No phone numbers, because we never have any. */
export function questionFor(message: string, history: AssistantQuestion["history"], { request, plan }: LoadedPlan): AssistantQuestion {
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const apart = mutualApart(request.guests);
  return {
    message,
    history,
    tables: request.tables.map(({ id, name, capacity, warmth, accessible, zone }) => ({ id, name, capacity, warmth, accessible, zone })),
    parties: (request.parties ?? []).map(({ id, name, keepTogether }) => ({ id, name, keepTogether })),
    guests: request.guests.map((g) => {
      const needs = [
        g.elderly && "elderly",
        g.warmthPriority && "asked for a warm seat",
        g.wheelchair && "wheelchair",
        g.meal && `eats ${MEAL_LABELS[g.meal]}`,
        g.locked && "pinned to this table",
      ].filter((n): n is string => !!n);
      const apartFrom = [...(apart.get(g.id) ?? [])];
      return {
        id: g.id,
        name: guestName(g, parties),
        rsvp: g.rsvp ?? "pending",
        ...(g.partyId ? { partyId: g.partyId } : {}),
        ...(plan.assignments[g.id] ? { tableId: plan.assignments[g.id] } : {}),
        ...(needs.length ? { needs } : {}),
        ...(apartFrom.length ? { apartFrom } : {}),
      };
    }),
  };
}

function mutualApart(guests: Guest[]) {
  const apart = new Map<string, Set<string>>();
  const add = (a: string, b: string) => apart.set(a, (apart.get(a) ?? new Set()).add(b));
  for (const g of guests) {
    for (const other of g.keepApart ?? []) {
      add(g.id, other);
      add(other, g.id);
    }
  }
  return apart;
}

const isWarm = (t: Table) => (t.warmth ?? 5) >= WARM_TARGET && t.zone !== "door";

export interface Change {
  list: SolveRequest;
  /** Seated guests a warm seat was just asked for. The solver moves a few more people for them. */
  seekWarmth: string[];
  /** The people this is about, including anyone just added. */
  about: Set<string>;
}

/** The planner's guest list with the actions written into it. */
export function applyActions(list: SolveRequest, actions: AssistantAction[]): Change {
  const guests = new Map(list.guests.map((g) => [g.id, g]));
  const parties = new Map((list.parties ?? []).map((p) => [p.id, p]));
  const seekWarmth = new Set<string>();
  const about = new Set<string>();
  const edit = (id: string, change: Partial<Guest>) => {
    const g = guests.get(id);
    if (!g) return;
    guests.set(id, { ...g, ...change });
    about.add(id);
  };
  const unpin = (id: string) => {
    const g = guests.get(id);
    if (g?.locked) guests.set(id, { ...g, locked: undefined, tableId: undefined });
  };
  /** A family that sits together moves as one, so a pin on one of them is a pin on all. */
  const withFamily = (ids: string[]) => {
    const together = new Set(ids.map((id) => guests.get(id)?.partyId).filter((p) => p && parties.get(p)?.keepTogether));
    return [...guests.values()].filter((g) => ids.includes(g.id) || (g.partyId && together.has(g.partyId))).map((g) => g.id);
  };

  for (const a of actions) {
    if (a.type === "add_guests") {
      const name = a.family || (a.names.length > 1 ? `${a.names[0].split(" ").at(-1)} family` : "");
      const known = [...parties.values()].filter((p) => (a.partyId ? p.id === a.partyId : p.name === name));
      const party = known.length === 1 ? known[0].id : name ? freshId("P", parties, 3) : undefined;
      if (party && known.length !== 1) parties.set(party, { id: party, name, keepTogether: true });
      for (const name of a.names) {
        const id = freshId("G", guests, 4);
        guests.set(id, { id, name, partyId: party, rsvp: "yes" });
        about.add(id);
      }
    } else if (a.type === "keep_family_together") {
      const party = parties.get(a.partyId);
      if (!party) continue;
      parties.set(a.partyId, { ...party, keepTogether: a.on });
      for (const g of guests.values()) if (g.partyId === a.partyId) about.add(g.id);
    } else if (a.type === "seat") {
      withFamily(a.guestIds).forEach(unpin);
      for (const id of a.guestIds) edit(id, { locked: true, tableId: a.tableId });
    } else if (a.type === "unpin") {
      withFamily(a.guestIds).forEach(unpin);
      for (const id of a.guestIds) edit(id, {});
    } else if (a.type === "keep_apart") {
      const others = new Set(a.otherIds);
      for (const id of a.guestIds) {
        const now = guests.get(id)?.keepApart ?? [];
        edit(id, { keepApart: a.on ? [...new Set([...now, ...others])] : now.filter((o) => !others.has(o)) });
      }
      for (const id of a.otherIds) {
        const now = guests.get(id)?.keepApart ?? [];
        edit(id, a.on ? {} : { keepApart: now.filter((o) => !a.guestIds.includes(o)) });
      }
    } else if (a.type === "need") {
      // The newer wish wins: whoever was put at a cold table by hand may leave it again.
      const good = new Set(list.tables.filter((t) => (a.need === "warm" ? isWarm(t) : t.accessible)).map((t) => t.id));
      if (a.on) withFamily(a.guestIds).filter((id) => !good.has(guests.get(id)?.tableId ?? "")).forEach(unpin);
      for (const id of a.guestIds) {
        edit(id, a.need === "warm" ? { warmthPriority: a.on } : { wheelchair: a.on });
        if (a.need === "warm" && a.on) seekWarmth.add(id);
      }
    } else if (a.type === "attendance") {
      for (const id of a.guestIds) edit(id, { rsvp: a.coming ? "yes" : "no", replied: true });
    }
  }
  return { list: { ...list, guests: [...guests.values()], parties: [...parties.values()] }, seekWarmth: [...seekWarmth], about };
}

function freshId(letter: string, taken: Map<string, unknown>, digits: number): string {
  for (let n = taken.size + 1; ; n++) {
    const id = `${letter}${String(n).padStart(digits, "0")}`;
    if (!taken.has(id)) return id;
  }
}

/** "A, B and C" */
const join = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** "Sharma family (groom's grandparents)" is read out as "Sharma family". */
const spoken = (name: string) => name.replace(/\s*\([^)]*\)/g, "").trim();

/** Who these people are, the way you would say it. */
export function whoAre(ids: string[], request: SolveRequest): string {
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const people = request.guests.filter((g) => ids.includes(g.id));
  const party = people[0]?.partyId;
  if (people.length > 1 && party && people.every((g) => g.partyId === party)) {
    const everyone = request.guests.filter((g) => g.partyId === party);
    if (everyone.length === people.length) return `the ${spoken(parties.get(party)?.name ?? "family")}`.replace(/^the (.*'s )/, "$1");
  }
  const names = people.map((g) => spoken(guestName(g, parties)));
  return names.length > 4 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : join(names);
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What really happened, read off the solved plan. The model's own words are never used for this. */
export function whatHappened(actions: AssistantAction[], change: Change, before: LoadedPlan, after: { request: SolveRequest; plan: Plan }): string {
  const { request, plan } = after;
  const tables = new Map(request.tables.map((t) => [t.id, t]));
  const name = (tid: string) => tables.get(tid)?.name ?? tid;
  const tablesOf = (ids: string[]) => [...new Set(ids.map((id) => plan.assignments[id]).filter(Boolean))];
  const at = (ids: string[]) => join(tablesOf(ids).map(name));
  const is = (ids: string[]) => {
    const who = whoAre(ids, request);
    return ids.length === 1 || (who.endsWith("family") && !who.includes(" and ")) ? "is" : "are";
  };
  const together = new Set((request.parties ?? []).filter((p) => p.keepTogether).map((p) => p.id));
  const partyOf = new Map(request.guests.map((g) => [g.id, g.partyId]));
  /** Did relatives who weren't named come along? */
  const brought = (ids: string[]) =>
    plan.moved.some((m) => !ids.includes(m.guestId) && together.has(partyOf.get(m.guestId) ?? "") && ids.some((id) => partyOf.get(id) === partyOf.get(m.guestId)));
  const said: string[] = [];

  for (const a of actions) {
    if (a.type === "add_guests") {
      const added = [...change.about].filter((id) => !before.request.guests.some((g) => g.id === id));
      said.push(`${capital(whoAre(added, request))} ${is(added)} on the list, at ${at(added)}.`);
      continue;
    }
    if (a.type === "keep_family_together") {
      const ids = request.guests.filter((g) => g.partyId === a.partyId && g.rsvp !== "no").map((g) => g.id);
      said.push(a.on ? `${capital(whoAre(ids, request))} will always sit together, now at ${at(ids)}.` : `${capital(whoAre(ids, request))} may be split over two tables now.`);
      continue;
    }
    const who = capital(whoAre(a.guestIds, request));
    const be = is(a.guestIds);
    if (a.type === "seat") {
      const table = tables.get(a.tableId);
      const isCold = !!table && !isWarm(table);
      const feelIt = request.guests.filter(
        (g) => isCold && (g.elderly || g.warmthPriority) && plan.assignments[g.id] === a.tableId && before.plan.assignments[g.id] !== a.tableId && (a.guestIds.includes(g.id) || brought(a.guestIds)),
      );
      const stayed = a.guestIds.every((id) => before.plan.assignments[id] === a.tableId);
      const absent = a.guestIds.every((id) => !plan.assignments[id]);
      said.push(
        absent
          ? `${who} ${be} not coming, so the seat at ${name(a.tableId)} is kept for if that changes.`
          : stayed
            ? `${who} ${be} already at ${name(a.tableId)}, and will stay there.`
            : `${who} ${be} at ${name(a.tableId)} now${brought(a.guestIds) ? ", with the rest of the family" : ""}.`,
      );
      if (feelIt.length) {
        said.push(`${capital(whoAre(feelIt.map((g) => g.id), request))} ${feelIt.length === 1 ? "needs" : "need"} a warm seat, and ${name(a.tableId)} isn't a warm table.`);
      }
    } else if (a.type === "unpin") {
      said.push(`${who} can be moved again when the plan needs it.`);
    } else if (a.type === "keep_apart") {
      const others = whoAre(a.otherIds, request);
      const one = tablesOf(a.guestIds);
      const two = tablesOf(a.otherIds);
      const where = one.length === 1 && two.length === 1 ? ` They are at ${name(one[0])} and ${name(two[0])}.` : "";
      said.push(a.on ? `${who} and ${others} will never share a table.${where}` : `${who} and ${others} may share a table again.`);
    } else if (a.type === "attendance") {
      if (a.coming) said.push(`${who} ${be} coming, and ${be === "is" ? "sits" : "sit"} at ${at(a.guestIds)}.`);
      else said.push(`${who} ${be} not coming. ${a.guestIds.length === 1 ? "That seat is" : `Those ${a.guestIds.length} seats are`} free.`);
    } else if (!a.on) {
      said.push(`${who} no longer ${a.guestIds.length === 1 ? "needs" : "need"} ${a.need === "warm" ? "a warm seat" : "a step-free table"}.`);
    } else if (a.need === "wheelchair") {
      said.push(`${who} ${be} at ${at(a.guestIds)}, which is step-free.`);
    } else {
      const cold = a.guestIds.filter((id) => {
        const t = tables.get(plan.assignments[id]);
        return !t || !isWarm(t);
      });
      said.push(
        cold.length === 0
          ? `${who} ${be} at ${at(a.guestIds)}, one of the warm tables.`
          : `I've noted that ${whoAre(cold, request)} ${cold.length === 1 ? "needs" : "need"} a warm seat, but no warm table had room without moving too many people. You can still name a table.`,
      );
    }
  }

  // Families move as one, so relatives of the people asked about aren't "others".
  const families = new Set(request.guests.filter((g) => change.about.has(g.id) && g.partyId).map((g) => g.partyId));
  const others = plan.moved.filter((m) => !change.about.has(m.guestId) && !families.has(request.guests.find((g) => g.id === m.guestId)?.partyId)).length;
  if (others) said.push(`${others} other ${others === 1 ? "guest" : "guests"} changed table to make room.`);
  else if (plan.moved.length || plan.newlySeated.length) said.push("Nobody else moved.");
  return said.join(" ");
}

/** What was asked for, said in full. For when the words themselves were only "him" or "the second one". */
export function inFull(actions: AssistantAction[], request: SolveRequest): string | null {
  const [a] = actions;
  if (actions.length !== 1 || !("guestIds" in a)) return null;
  const who = whoAre(a.guestIds, request);
  if (a.type === "seat") return `Seat ${who} at ${request.tables.find((t) => t.id === a.tableId)?.name ?? a.tableId}`;
  if (a.type === "need") return `Find ${a.need === "warm" ? "a warm seat" : "a step-free table"} for ${who}`;
  if (a.type === "keep_apart" && a.on) return `Keep ${who} and ${whoAre(a.otherIds, request)} apart`;
  return null;
}

/** Why nothing changed, in the planner's own names. */
export function whyNot({ result, request }: Attempt): string {
  if (result.status === "CONFLICT") return "Someone else just changed this plan. Say it once more.";
  const reasons = (result.problems ?? []).slice(0, 2).map((p) => readableMessage(p, request).replace(/\blocked to\b/g, "meant for").replace("not accessible", "not step-free"));
  return reasons.length ? `I can't do that. ${reasons.join(" ")} Nothing was changed.` : "The solver stopped unexpectedly. Nothing was changed. Try again.";
}

/** A few things to say that work with this very guest list. */
export function examples({ request, plan }: LoadedPlan): string[] {
  const seated = request.guests.filter((g) => plan.assignments[g.id] && g.name);
  const count = (names: string[]) => names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>());
  const guestNames = count(seated.map((g) => g.name!));
  const partyNames = count((request.parties ?? []).map((p) => p.name ?? ""));
  const single = seated.filter((g) => guestNames.get(g.name!) === 1);
  const size = (p: Party) => seated.filter((g) => g.partyId === p.id).length;
  const family = (request.parties ?? []).find((p) => p.name && !p.name.includes("(") && partyNames.get(p.name) === 1 && size(p) > 1 && size(p) < 5);
  const now = plan.assignments[seated.find((g) => g.partyId === family?.id)?.id ?? ""];
  const table = request.tables.find((t) => t.id !== now && t.accessible && t.capacity >= 8 && /^Table \d+$/.test(t.name ?? ""));
  const elder = single.find((g) => g.elderly);
  const pair = single.filter((g) => !g.elderly && g.partyId !== family?.id);
  return [
    family && table && `Seat ${/'s /.test(family.name!) ? "" : "the "}${family.name} at table ${shortName(table.name!)}`,
    pair.length > 1 && `Keep ${pair[0].name} and ${pair.find((g) => g.partyId !== pair[0].partyId)?.name ?? pair[1].name} apart`,
    elder && `Where is ${elder.name} sitting?`,
    seated.some((g) => g.meal === "jain") && "How many Jain meals do we need?",
    "Which tables have free seats?",
  ].filter((e): e is string => !!e);
}
