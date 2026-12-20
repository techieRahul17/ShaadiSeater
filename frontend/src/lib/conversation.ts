import type { AssistantAction, AssistantAnswer } from "../api/types";
import { guestName } from "./plan";
import type { LoadedPlan } from "./plans";

/**
 * What makes "Ask me" a conversation. The reader on the server understands one whole sentence at a time, so this
 * remembers what was said and turns a short answer ("the one at table 37", "him", "and Dadi?") into that sentence.
 */

/** A guest or a family somebody may be talking about. */
export interface Person {
  id: string;
  kind: "guest" | "family";
  name: string;
  tables: string[];
  /** A guest's family. */
  family?: string;
}

interface Question {
  /** The sentence that is waiting for an answer. */
  text: string;
  /** The words in it that the answer replaces. Empty when the answer goes at the end. */
  phrase: string;
  need: "who" | "table" | "yes";
  options: Person[];
  /** For "Did you mean ...?" */
  guess?: string;
  /** Asked once more when the answer makes no sense. */
  again: string;
}

type Topic = { kind: "seat" | "warm" | "wheelchair" | "coming" | "away" | "where" | "replied" | "with" | "table" | "meal" };

export interface Memory {
  question?: Question;
  /** Who "him", "her" and "them" are. */
  who?: string[];
  /** Where "there" is. */
  table?: string;
  /** What "and Dadi?" asks again. */
  topic?: Topic["kind"];
}

/** Something to tap instead of typing. */
export interface Choice {
  label: string;
  say: string;
}

export interface Said {
  reply: string;
  choices?: Choice[];
  memory: Memory;
}

/** Either an answer already, changes to make, or a whole sentence for the reader. */
export type Step = Said | { actions: AssistantAction[]; text: string; memory: Memory } | { ask: string; memory: Memory };

// ---------------------------------------------------------------- words and names, matched the way the reader does it

const FILLER = new Set("the my our please to at a an all of everyone in from guest guests members ji".split(" "));
const KIN = new Set("uncle aunt aunty auntie cousin friend brother sister".split(" "));
const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const PLACE = "(?:seat|put|move|place|shift|sit)";

/** "table twenty one" becomes "table 21". */
function digits(text: string): string {
  return text
    .replace(new RegExp(`\\b(${TENS.join("|")})(?:[ -](${UNITS.slice(1, 10).join("|")}))?\\b`, "gi"), (_, ten: string, one?: string) =>
      String((TENS.indexOf(ten.toLowerCase()) + 2) * 10 + (one ? UNITS.indexOf(one.toLowerCase()) : 0)),
    )
    .replace(new RegExp(`\\b(table|number) (${UNITS.join("|")})\\b`, "gi"), (_, t: string, n: string) => `${t} ${UNITS.indexOf(n.toLowerCase())}`);
}

const words = (text: string) =>
  (text.toLowerCase().replace(/\u2019/g, "'").replace(/'s\b|'/g, "").match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => !FILLER.has(w));

const fits = (asked: string[], name: string) => {
  const have = words(name);
  return asked.length > 0 && asked.every((w) => have.some((h) => h === w || (w.length > 3 && h.startsWith(w))));
};

function best<T extends { name: string }>(asked: string[], items: T[]): T[] {
  const hits = items.filter((i) => fits(asked, i.name));
  const whole = hits.filter((i) => asked.every((w) => words(i.name).includes(w)));
  const exact = whole.filter((i) => words(i.name).every((w) => asked.includes(w)));
  return exact.length ? exact : whole.length ? whole : hits;
}

interface Hall {
  guests: Person[];
  families: Person[];
  tables: { id: string; name: string; free: number }[];
}

export function hallOf({ request, plan }: LoadedPlan): Hall {
  const parties = new Map((request.parties ?? []).map((p) => [p.id, p]));
  const taken = new Map<string, number>();
  for (const t of Object.values(plan.assignments)) taken.set(t, (taken.get(t) ?? 0) + 1);
  const tables = request.tables.map((t) => ({ id: t.id, name: t.name || t.id, free: t.capacity - (taken.get(t.id) ?? 0) }));
  const nameOf = new Map(tables.map((t) => [t.id, t.name]));
  const at = (id: string) => nameOf.get(plan.assignments[id]);
  return {
    tables,
    guests: request.guests.map((g) => ({
      id: g.id,
      kind: "guest",
      name: guestName(g, parties),
      tables: [at(g.id)].filter((t): t is string => !!t),
      family: g.partyId ? (parties.get(g.partyId)?.name ?? undefined) : undefined,
    })),
    families: (request.parties ?? []).map((p) => ({
      id: p.id,
      kind: "family",
      name: p.name || p.id,
      tables: [...new Set(request.guests.filter((g) => g.partyId === p.id).flatMap((g) => at(g.id) ?? []))],
    })),
  };
}

const NUMBERED = /\s*\b(?:(?:at|on|from|to|in|for) )?(?:the )?(?:table|number) (?:number )?([\w-]+)/i;

const tableCalled = (hall: Hall, said: string) =>
  hall.tables.find((t) => [t.name, t.id, t.name.replace(/^table /i, "")].some((n) => n.toLowerCase() === said.toLowerCase()));

/** Everyone a phrase could mean. Empty when it isn't only a name. */
function whoIs(hall: Hall, phrase: string): Person[] {
  const spot = phrase.match(NUMBERED);
  const table = spot && tableCalled(hall, spot[1])?.name;
  if (spot && !table) return [];
  const here = (people: Person[]) => (table ? people.filter((p) => p.tables.includes(table)) : people);
  const guests = here(hall.guests);
  const families = here(hall.families);
  const known = new Set([...guests, ...families].flatMap((p) => words(p.name)));
  let asked = words(spot ? phrase.replace(NUMBERED, " ") : phrase).filter((w) => !KIN.has(w) || known.has(w));
  if (asked.includes("family")) {
    asked = asked.filter((w) => w !== "family");
    const hits = best(asked, families);
    if (hits.length) return hits;
    const homes = new Set(best(asked, guests).map((g) => g.family));
    return families.filter((f) => homes.has(f.name));
  }
  const hits = best(asked, guests);
  return hits.length ? hits : best(asked, families);
}

/** Words the reader takes as exactly this person. */
function nameFor(hall: Hall, p: Person): string {
  const alone = whoIs(hall, p.name);
  return (alone.length === 1 && alone[0].id === p.id) || !p.tables.length ? p.name : `${p.name} at ${p.tables[0]}`;
}

function nameAll(hall: Hall, ids: string[]): string | null {
  const people = hall.guests.filter((g) => ids.includes(g.id));
  if (!people.length) return null;
  if (people.length === 1) return nameFor(hall, people[0]);
  const family = hall.families.find((f) => f.name === people[0].family);
  const members = hall.guests.filter((g) => family && g.family === family.name);
  if (family && members.length === people.length && people.every((p) => p.family === family.name)) return nameFor(hall, family);
  return people.length <= 6 ? people.map((p) => nameFor(hall, p)).join(" and ") : null;
}

const list = (items: string[], last = "and") => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Where a phrase is in a sentence, whatever its punctuation. */
function locate(text: string, phrase: string): [number, number] | null {
  const parts = phrase.toLowerCase().match(/[\p{L}\p{N}_'-]+/gu);
  if (!parts) return null;
  const all = [...text.replace(/\u2019/g, "'").matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${parts.map(escape).join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "giu"))];
  // In "swap Rahul at table 3 with Rahul", it's the second one that is still unclear.
  const hit = all.find((m) => !/^ (?:at|on|from) (?:table|number) /i.test(text.slice(m.index + m[0].length))) ?? all[0];
  return hit ? [hit.index, hit.index + hit[0].length] : null;
}

/** The words in a sentence that stand for this name. */
function mention(text: string, name: string): string | null {
  const parts = text.replace(/\u2019/g, "'").match(/[\p{L}\p{N}_'-]+/gu) ?? [];
  for (let size = Math.min(parts.length, 8); size > 0; size--) {
    for (let i = 0; i + size <= parts.length; i++) {
      const run = parts.slice(i, i + size);
      if (words(run[0]).length && words(run[size - 1]).length && fits(words(run.join(" ")), name)) return run.join(" ");
    }
  }
  return null;
}

function swapIn(text: string, phrase: string, by: string): string {
  if (!phrase) return `${text} ${by}`;
  const spot = locate(text, phrase);
  return spot ? `${text.slice(0, spot[0])}${by}${text.slice(spot[1])}` : `${text} ${by}`;
}

// ---------------------------------------------------------------- asking back

const MAX_CHOICES = 6;

function whichOne(text: string, phrase: string, options: Person[]): Said {
  const names = [...new Set(options.map((o) => o.name))];
  const many = options.length > MAX_CHOICES;
  const asked = phrase.trim().replace(/(^|\s)(\p{Ll})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
  const where = (o: Person) => (o.tables.length ? `at ${list(o.tables.slice(0, 2))}` : "with no seat");
  const reply =
    names.length === 1
      ? `There are ${options.length} called ${names[0]}: ${many ? "at different tables" : list(options.map(where), "and")}. Which one?`
      : many
        ? `I know ${options.length} people called ${asked}. Which one? A surname or a table is enough.`
        : `Which ${asked}: ${list(names, "or")}?`;
  return {
    reply: capital(reply),
    choices: options.slice(0, MAX_CHOICES).map((o) => {
      const say = o.tables.length ? `${o.name} at ${o.tables[0]}` : o.name;
      return { label: o.tables.length ? `${o.name}, ${o.tables[0]}` : o.name, say };
    }),
    memory: { question: { text, phrase, need: "who", options, again: capital(reply) } },
  };
}

function whichTable(hall: Hall, text: string, phrase: string, reply: string): Said {
  const roomy = [...hall.tables].filter((t) => t.free > 0).sort((a, b) => b.free - a.free).slice(0, 4);
  return {
    reply,
    choices: roomy.map((t) => ({ label: `${t.name}, ${t.free} free`, say: t.name })),
    memory: { question: { text, phrase, need: "table", options: [], again: reply } },
  };
}

// ---------------------------------------------------------------- understanding an answer

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
const CHATTER = new Set("one ones it its is thats that this i im mean meant mean yes yeah yep no nope not sorry actually sitting sits seated who whos person called named with and or us him her them she he oh ok okay well just".split(" "));

/** The options an answer leaves, or null when it isn't an answer to the question. */
function pick(said: string, options: Person[]): Person[] | null {
  let text = digits(said.toLowerCase().replace(/\u2019/g, "'"));
  let left = options;
  let used = false;
  const spot = text.match(/\b(?:table|number) (?:number )?([\w-]+)/) ?? text.match(/^\D*(\d+)\D*$/);
  if (spot) {
    const there = options.filter((o) => o.tables.some((t) => t.toLowerCase().replace(/^table /, "") === spot[1]));
    const nth = !/table|number/.test(spot[0]) && !there.length ? options[Number(spot[1]) - 1] : undefined;
    left = nth ? [nth] : there;
    used = true;
    text = text.replace(/table|number/g, " ").replace(spot[1], " ");
  }
  const order = text.match(new RegExp(`\\b(${ORDINALS.join("|")}|last|former|latter)\\b`));
  if (order) {
    const i = order[1] === "last" || order[1] === "latter" ? options.length - 1 : order[1] === "former" ? 0 : ORDINALS.indexOf(order[1]);
    left = options[i] ? [options[i]] : [];
    used = true;
    text = text.replace(order[0], " ");
  }
  if (/\b(both|all|everyone|every)\b/.test(text)) {
    used = true;
    text = text.replace(/\b(both|all|everyone|every|of them)\b/g, " ");
  }
  const rest = words(text).filter((w) => !CHATTER.has(w));
  if (rest.length) {
    const named = best(rest, left);
    const hits = named.length ? named : left.filter((o) => fits(rest, `${o.name} ${o.family ?? ""}`));
    // Words that fit nobody asked about: something else is being said.
    if (!hits.length) return best(rest, options).length ? [] : null;
    return hits;
  }
  return used ? left : null;
}

const YES = /^\W*(yes|yeah|yep|yup|sure|correct|right|exactly|haan|ok|okay)\b[\s,!.]*(please|that one|that's right|i do|i did)?\W*$/i;
const NO = /^\W*(no|nope|nah|wrong|not that one)\W*$/i;
const STOP = /^\W*(cancel|stop|never ?mind|forget it|leave it|nothing)( (that|it))?\W*$/i;
const THANKS = /^\W*(thanks|thank you|thankyou|great|perfect|nice|cool|awesome|good|super|well done|got it)\b[^?]{0,20}$/i;
const HELLO = /^\W*(hi|hello|hey|namaste|good (morning|evening|afternoon))( there)?\W*$/i;
const LEAD = /^(?:(?:and|also|then|now|so|but|ok|okay|no|actually|sorry|wait|oh|please|i mean|i meant|same for|the same for|what about|how about)\b[\s,]*)+/i;
const TAIL = /[\s,]*\b(?:too|also|as well|instead|then|please|same)$/i;
const DIET = /^(?:for )?(?:the )?(non[- ]?veg\w*|veg\w*|jain)(?: (?:meals?|ones?|food|guests?|plates?))?$/i;

/** The last thing asked or done, about someone else. */
function aboutAnother(topic: Memory["topic"], who: string, table?: string): string | null {
  switch (topic) {
    case "seat":
      return table ? `seat ${who} at ${table}` : null;
    case "warm":
      return `${who} needs a warm seat`;
    case "wheelchair":
      return `${who} needs a wheelchair`;
    case "coming":
      return `${who} is coming`;
    case "away":
      return `${who} is not coming`;
    case "replied":
      return `is ${who} coming`;
    case "with":
      return `who is sitting with ${who}`;
    case "where":
      return `where is ${who} sitting`;
    default:
      return null;
  }
}

/** New guests for one of several families with the same name. The reader can't tell those apart by name. */
function addTo(text: string, family: Person): AssistantAction[] | null {
  const m = digits(text).match(/^add (\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten) .*\b(?:to|for|from|in|with)\b/i);
  if (!m || family.kind !== "family") return null;
  const count = /^an?$/i.test(m[1]) ? 1 : Number(m[1]) || UNITS.indexOf(m[1].toLowerCase());
  if (count < 1 || count > 30) return null;
  return [{ type: "add_guests", family: family.name, partyId: family.id, names: Array.from({ length: count }, (_, i) => `Guest ${i + 1} of ${family.name}`) }];
}

/** Put a sentence together from what was just said and what was said before. */
export function follow(message: string, memory: Memory, current: LoadedPlan): Step {
  const hall = hallOf(current);
  const said = digits(message.trim().replace(/\u2019/g, "'").replace(/[\s.!?,]+$/, ""));
  const { question, ...known } = memory;

  if (STOP.test(said)) return { reply: question ? "No problem. Nothing was changed." : "All right. To take back the last change, say undo.", memory: known };

  if (question) {
    const again = { reply: question.again, memory };
    if (question.need === "yes") {
      if (YES.test(said)) return { ask: swapIn(question.text, question.phrase, question.guess!), memory: known };
      if (NO.test(said)) {
        const reply = "Sorry. What is the name on the guest list?";
        return { reply, memory: { ...known, question: { ...question, need: "who", options: [], again: reply } } };
      }
    }
    if (question.need === "table") {
      const spot = said.match(/^(?:(?:no|to|at|on|the|then|ok|okay|try|put (?:him|her|them) at|make it)[\s,]+)*(?:(?:table|number) (?:number )?)?([\w-]+)$/i);
      const table = spot && tableCalled(hall, spot[1]);
      if (table) return { ask: swapIn(question.text, question.phrase, question.phrase ? table.name : `at ${table.name}`), memory: known };
      if (spot && /\d/.test(spot[1])) return { ...again, reply: `There is no table ${spot[1]}. ${question.again}` };
    }
    if (question.need === "who") {
      const left = question.options.length ? pick(said, question.options) : null;
      if (left?.length === 0) return { ...again, reply: `None of them fits that. ${question.again}`, choices: whichOne(question.text, question.phrase, question.options).choices };
      const everyone = !!left && left.length > 1 && left.length <= MAX_CHOICES && /\b(both|all|everyone)\b/i.test(said);
      if (left && (left.length === 1 || everyone)) {
        const actions = left.length === 1 ? addTo(question.text, left[0]) : null;
        if (actions) return { actions, text: swapIn(question.text, question.phrase, left[0].name), memory: known };
        return { ask: swapIn(question.text, question.phrase, left.map((p) => nameFor(hall, p)).join(" and ")), memory: known };
      }
      if (left) {
        const next = whichOne(question.text, question.phrase, left);
        return { ...next, memory: { ...known, ...next.memory } };
      }
    }
    // Somebody else's name altogether: "no, Priya".
    const other = said.replace(LEAD, "");
    if (question.need !== "table" && whoIs(hall, other).length) return { ask: swapIn(question.text, question.phrase, other), memory: known };
  }

  if (HELLO.test(said)) return { reply: "Hello! Tell me who to seat and where, or ask me about anyone on the guest list.", memory };
  if (THANKS.test(said)) return { reply: "You're welcome. Anything else to change?", memory };
  if (!question && (YES.test(said) || NO.test(said))) return { reply: "All right. Tell me what to change, or ask about a guest.", memory };

  // ---- a sentence of its own, or one that leans on the last one
  const led = LEAD.test(said) || TAIL.test(said);
  let text = said.replace(LEAD, "").replace(TAIL, "").trim() || said;

  // "there", "his family", "him"
  const table = known.table;
  if (table && !/^how many\b/i.test(text)) {
    text = text.replace(/\b(?:at |on |to )?(?:that|this|the same|same) table\b(?! as\b)/i, `at ${table}`).replace(/\b(?:over )?there$/i, `at ${table}`);
    text = text.replace(/^who else (?=(?:is|sits|are)\b.* at )/i, "who ");
  }
  const pronoun = text.match(/\b(?:him|her|he|she|them|they|his|their|that (?:guest|person|family)|the (?:whole |entire )?family)\b/i);
  const ownName = /\b(?:the )(?:whole |entire )?family\b/i.test(text) && !known.who;
  if (pronoun && !ownName) {
    if (!known.who?.length) {
      const reply = "Who do you mean? Tell me the name.";
      return { reply, memory: { ...known, question: { text, phrase: pronoun[0], need: "who", options: [], again: reply } } };
    }
    const home = hall.families.find((f) => f.name === hall.guests.find((g) => known.who!.includes(g.id))?.family);
    const family = home && nameFor(hall, home);
    if (family) text = text.replace(/\b(?:(?:his|her|their|that) (?:whole |entire )?|the (?:whole |entire )?)family\b/i, () => family);
    const name = nameAll(hall, known.who);
    if (name) text = text.replace(/\b(?:him|her|he|she|them|they|that (?:guest|person))\b/gi, () => name);
  }

  const toTable = text.match(/^(to |at )?(?:the )?(?:(?:table|number) (?:number )?)([\w-]+)$/i);
  const target = toTable && tableCalled(hall, toTable[2]);
  if (target) {
    const who = known.who && nameAll(hall, known.who);
    if (who && (known.topic === "seat" || (toTable[1] && /to/i.test(toTable[1])))) return { ask: `seat ${who} at ${target.name}`, memory: known };
    return { ask: `who is at ${target.name}`, memory: known };
  }
  const diet = text.match(DIET);
  if (diet && known.topic === "meal") return { ask: `how many ${diet[1]} meals do we need`, memory: known };
  if (!pronoun && whoIs(hall, text).length) {
    const same = led ? aboutAnother(known.topic, text, table) : null;
    return { ask: same ?? `where is ${text} sitting`, memory: known };
  }
  return { ask: text === said ? message.trim() : text, memory: known };
}

// ---------------------------------------------------------------- remembering the reply

function topicOf(text: string): Memory["topic"] {
  if (/^(?:where|find|which table (?:is|are))\b/i.test(text)) return "where";
  if (/^who\b.*\b(?:with|next to|beside|near)\b/i.test(text)) return "with";
  if (/^(?:who|show|open)\b.*\btable\b/i.test(text)) return "table";
  if (/^(?:is|are|has|have|did)\b/i.test(text)) return "replied";
  if (/\b(?:veg|jain|meals?)\b/i.test(text)) return "meal";
  return undefined;
}

/** What an answer from the reader means for the rest of the conversation. */
export function remember(sent: string, answer: AssistantAnswer, memory: Memory, before: Memory, current: LoadedPlan): Said {
  const hall = hallOf(current);
  const reply = answer.reply;
  const text = digits(sent.replace(/[\s.!?,]+$/, ""));
  const keep = (next: Said): Said => ({ ...next, memory: { ...memory, ...next.memory } });

  const could = reply.match(/^(.+?) could be .+ Say it again with the full name\.$/);
  const several = reply.match(/^There (?:is more than one|are \d+ entries called) (.+?), (?:at|and) /);
  const phrase = could ? could[1] : several && mention(text, several[1]);
  if (phrase && locate(text, phrase)) {
    const options = several ? [...hall.guests, ...hall.families].filter((p) => p.name === several[1]) : whoIs(hall, phrase);
    if (options.length > 1) return keep(whichOne(text, text.slice(...locate(text, phrase)!), options));
  }
  const missing = reply.match(/^I can't find (.+) on the guest list\.(?: Did you mean (.+)\?)?$/);
  if (missing && locate(text, missing[1])) {
    const guess = missing[2];
    const again = guess ? `Did you mean ${guess}?` : "What is the name on the guest list?";
    return keep({
      reply: guess ? reply : `${reply} ${again}`,
      choices: guess ? [{ label: `Yes, ${guess}`, say: "Yes" }] : undefined,
      memory: { question: { text, phrase: missing[1], need: guess ? "yes" : "who", options: [], guess, again } },
    });
  }
  const noTable = reply.match(/^There is no (table [\w-]+)\.$/);
  if (noTable && locate(text, noTable[1])) return keep(whichTable(hall, text, noTable[1], `${reply} Which table instead?`));
  const beside = /sits at more than one table, or none yet/.test(reply) && text.match(new RegExp(`^(${PLACE} .+?) (?:with|next to|near|beside) `, "i"));
  if (beside) return keep(whichTable(hall, beside[1], "", `${reply.split(".")[0]}. Which table should it be?`));

  if (/^I can seat or swap people/.test(reply)) {
    const open = text.match(new RegExp(`^${PLACE} (.+)$`, "i"));
    const who = open ? whoIs(hall, open[1]) : [];
    if (open && who.length) return keep(whichTable(hall, text, "", `Which table should ${who.length === 1 ? who[0].name : open[1]} go to?`));
    if (before.question) return { reply: `Sorry, I didn't follow. ${before.question.again}`, memory: before };
    const name = memory.who?.length === 1 && hall.guests.find((g) => g.id === memory.who![0])?.name;
    const help = reply.replace(/ Try: .*/, "");
    return { reply: name ? `I didn't follow that. If it's about ${name}, try \u201cmove them to table 10\u201d or \u201cwho is sitting with them?\u201d` : `I didn't follow that. ${help}`, memory };
  }

  // A question that was answered: remember who and where it was about.
  const topic = topicOf(text) ?? memory.topic;
  const about = topic === "with" ? text.replace(/^.*?\b(?:with|next to|beside|near)\b/i, "") : text.replace(/^(?:where|which table|find|show me|show|is|are|has|have|did|does|do|will)\b(?: (?:is|are|does|do|will)\b)?/i, "");
  const asked = topic === "where" || topic === "with" || topic === "replied" ? whoIs(hall, about.replace(/\b(?:sitting|sit|sits|seated|coming|attending|replied|reply|answered|yet)\b/gi, "").trim()) : [];
  const who = answer.show?.guestId ? [answer.show.guestId] : asked.length === 1 ? membersOf(hall, asked[0]) : memory.who;
  const table = answer.show ? hall.tables.find((t) => t.id === answer.show!.tableId)?.name : memory.table;
  return { reply, memory: { who, table, topic } };
}

const membersOf = (hall: Hall, p: Person) => (p.kind === "guest" ? [p.id] : hall.guests.filter((g) => g.family === p.name && g.tables.some((t) => p.tables.includes(t))).map((g) => g.id));

/** Who and where a change was about, so the next message can lean on it. */
export function rememberChange(actions: AssistantAction[], about: string[], current: LoadedPlan): Memory {
  const first = actions[0];
  const who = first.type === "keep_apart" || !("guestIds" in first) ? about : first.guestIds;
  const tid = first.type === "seat" ? first.tableId : current.plan.assignments[who[0]];
  const topic: Memory["topic"] = first.type === "seat" ? "seat" : first.type === "need" ? first.need : first.type === "attendance" ? (first.coming ? "coming" : "away") : undefined;
  const table = current.request.tables.find((t) => t.id === tid);
  return { who, table: table && (table.name || table.id), topic };
}
