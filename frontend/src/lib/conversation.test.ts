import { describe, expect, it } from "vitest";
import type { AssistantAnswer, Plan, SolveRequest } from "../api/types";
import { type Memory, type Said, follow, remember, rememberChange } from "./conversation";

const request: SolveRequest = {
  eventId: "e",
  tables: [1, 2, 3, 10].map((n) => ({ id: `T${n}`, name: `Table ${n}`, capacity: 4 })),
  parties: [
    { id: "P1", name: "Kapoor family", keepTogether: true },
    { id: "P2", name: "Rao family", keepTogether: true },
    { id: "P3", name: "Mehta family", keepTogether: true },
    { id: "P4", name: "Mehta family", keepTogether: true },
  ],
  guests: [
    { id: "A", name: "Rahul Kapoor", partyId: "P1" },
    { id: "B", name: "Rahul Kapoor", partyId: "P2" },
    { id: "C", name: "Rahul Ghosh" },
    { id: "D", name: "Suresh Mama", partyId: "P2" },
    { id: "E", name: "Ramesh Chacha", partyId: "P1" },
    { id: "F", name: "Priya Mehta", partyId: "P3" },
    { id: "G", name: "Asha Mehta", partyId: "P4" },
  ],
};
const current = { request, plan: { assignments: { A: "T1", B: "T2", C: "T3", D: "T2", E: "T1", F: "T1", G: "T3" } } as unknown as Plan };
const answer = (reply: string, extra: Partial<AssistantAnswer> = {}): AssistantAnswer => ({ reply, actions: [], show: null, engine: "basic", ...extra });
const hears = (sent: string, reply: string, memory: Memory = {}) => remember(sent, answer(reply), memory, memory, current);
const say = (text: string, memory: Memory) => follow(text, memory, current);
const HELP = "I can seat or swap people, keep them apart, count meals and tell you where someone sits. Try: seat someone at table 10.";

// The wording of these replies is fixed by test_replies_the_page_builds_on in the backend.
const which = hears("move rahul to table 10", "Rahul could be Rahul Kapoor, Rahul Ghosh. Say it again with the full name.");
const twoKapoors = say("rahul kapoor", which.memory) as Said;

describe("answering a question", () => {
  it("narrows the choice down, then finishes the first sentence", () => {
    expect(which.reply).toBe("Which Rahul: Rahul Kapoor or Rahul Ghosh?");
    expect(which.choices?.map((c) => c.label)).toEqual(["Rahul Kapoor, Table 1", "Rahul Kapoor, Table 2", "Rahul Ghosh, Table 3"]);
    expect(twoKapoors.reply).toBe("There are 2 called Rahul Kapoor: at Table 1 and at Table 2. Which one?");
    expect(say("from table 2", twoKapoors.memory)).toMatchObject({ ask: "move Rahul Kapoor at Table 2 to table 10" });
  });

  it.each(["2", "table two", "the second one", "the one at table 2", "Rahul Kapoor at Table 2", "I mean the one from the Rao family"])("takes %s", (said) => {
    expect(say(said, twoKapoors.memory)).toMatchObject({ ask: "move Rahul Kapoor at Table 2 to table 10" });
  });

  it("takes both, someone else, or a new sentence", () => {
    expect(say("both of them", twoKapoors.memory)).toMatchObject({ ask: "move Rahul Kapoor at Table 1 and Rahul Kapoor at Table 2 to table 10" });
    expect(say("ghosh", which.memory)).toMatchObject({ ask: "move Rahul Ghosh to table 10" });
    expect(say("no, Suresh Mama", which.memory)).toMatchObject({ ask: "move Suresh Mama to table 10" });
    expect(say("How many Jain meals do we need?", which.memory)).toEqual({ ask: "How many Jain meals do we need?", memory: {} });
  });

  it("asks again when the answer fits nobody, and can be told to stop", () => {
    const again = say("table 3", twoKapoors.memory) as Said;
    expect(again.reply).toMatch(/^None of them fits that\. There are 2/);
    expect(again.memory).toEqual(twoKapoors.memory);
    expect(remember("hmm", answer(HELP), {}, which.memory, current)).toMatchObject({ reply: "Sorry, I didn't follow. Which Rahul: Rahul Kapoor or Rahul Ghosh?", memory: which.memory });
    expect(say("never mind", which.memory)).toEqual({ reply: "No problem. Nothing was changed.", memory: {} });
  });

  it("only replaces the name that is still unclear", () => {
    const second = hears("swap Rahul Kapoor at Table 1 with rahul kapoor", "There is more than one Rahul Kapoor, at Table 1 and Table 2. Say which, like: the Rahul Kapoor at Table 1.");
    expect(say("table 2", second.memory)).toMatchObject({ ask: "swap Rahul Kapoor at Table 1 with Rahul Kapoor at Table 2" });
  });

  it("settles a spelling slip with yes, or with the right name", () => {
    const slip = hears("seat Rames Chaca at table 10", "I can't find rames chaca on the guest list. Did you mean Ramesh Chacha?");
    expect(say("yes", slip.memory)).toMatchObject({ ask: "seat Ramesh Chacha at table 10" });
    const no = say("no", slip.memory) as Said;
    expect(say("Suresh Mama", no.memory)).toMatchObject({ ask: "seat Suresh Mama at table 10" });
  });

  it("asks for a table that is missing or doesn't exist", () => {
    const open = hears("move Suresh Mama", HELP);
    expect(open.reply).toBe("Which table should Suresh Mama go to?");
    expect(say("table 10", open.memory)).toMatchObject({ ask: "move Suresh Mama at Table 10" });
    const wrong = hears("seat Suresh Mama at table 99", "There is no table 99.", open.memory);
    expect(wrong.choices?.[0]).toEqual({ label: "Table 10, 4 free", say: "Table 10" });
    expect(say("10", wrong.memory)).toMatchObject({ ask: "seat Suresh Mama at Table 10" });
  });

  it("adds guests to the right one of two families with the same name", () => {
    const family = hears("Add two guests to the Mehta family", "There is more than one Mehta family, at Table 1 and Table 3. Say which, like: the Mehta family at Table 1.");
    expect(say("table 3", family.memory)).toMatchObject({ actions: [{ type: "add_guests", partyId: "P4", names: ["Guest 1 of Mehta family", "Guest 2 of Mehta family"] }] });
  });
});

describe("leaning on what was said before", () => {
  const seated = rememberChange([{ type: "seat", guestIds: ["B"], tableId: "T10" }], ["B"], { request, plan: { assignments: { B: "T10" } } as unknown as Plan });

  it("knows who him and his family are", () => {
    expect(seated).toEqual({ who: ["B"], table: "Table 10", topic: "seat" });
    expect(say("who is sitting with him?", seated)).toMatchObject({ ask: "who is sitting with Rahul Kapoor at Table 2" });
    expect(say("keep his family warm", seated)).toMatchObject({ ask: "keep Rao family warm" });
    expect((say("move him to table 3", {}) as Said).reply).toBe("Who do you mean? Tell me the name.");
  });

  it("carries on with another table, another person, or the same place", () => {
    expect(say("no, table 3 instead", seated)).toMatchObject({ ask: "seat Rahul Kapoor at Table 2 at Table 3" });
    expect(say("Ramesh Chacha too", seated)).toMatchObject({ ask: "seat Ramesh Chacha at Table 10" });
    expect(say("seat Ramesh Chacha there", seated)).toMatchObject({ ask: "seat Ramesh Chacha at Table 10" });
  });

  it("asks the same question about someone else", () => {
    const { memory } = remember("Where is Suresh Mama sitting?", answer("Suresh Mama is at Table 2.", { show: { tableId: "T2", guestId: "D" } }), {}, {}, current);
    expect(memory).toEqual({ who: ["D"], table: "Table 2", topic: "where" });
    expect(say("what about Ramesh Chacha?", memory)).toMatchObject({ ask: "where is Ramesh Chacha sitting" });
    expect(say("and veg?", { topic: "meal" })).toMatchObject({ ask: "how many veg meals do we need" });
  });

  it("leaves whole sentences and small talk alone", () => {
    for (const whole of ["Keep Suresh Mama and Ramesh Chacha apart", "Where is Priya Mehta sitting?", "Which tables have free seats?"]) expect(say(whole, seated)).toMatchObject({ ask: whole });
    expect(say("thanks!", seated)).toMatchObject({ reply: "You're welcome. Anything else to change?", memory: seated });
  });
});
