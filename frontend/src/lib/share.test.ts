import { beforeEach, describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { tableViews } from "./plan";
import { parseRoute } from "./route";
import { askMessage, groupMessage, guestMessage, hasNewTable, isShared, messageFor, oneGuest, recipients, rememberShared, sharedSoFar, toAsk, whatsappUrl, whoIsIn } from "./share";

const request: SolveRequest = {
  eventId: "e",
  tables: [
    { id: "T2", name: "Table 2", capacity: 4 },
    { id: "T10", name: "Table 10", capacity: 4 },
  ],
  parties: [
    { id: "P1", name: "Sharma family (groom's side)" },
    { id: "P2", name: "Rao family" },
  ],
  guests: [
    { id: "A", name: "Asha Sharma", partyId: "P1" },
    { id: "B", name: "Bina Sharma", partyId: "P1" },
    { id: "C", name: "Chetan Rao", partyId: "P2" },
    { id: "D", name: "Dev & Co*", rsvp: "yes" },
  ],
};
const plan = {
  assignments: { A: "T10", B: "T2", C: "T2", D: "T2" },
  moved: [{ guestId: "C", from: "T10", to: "T2" }],
  newlySeated: [],
} as unknown as Plan;
const views = tableViews(request, plan);
const event = { name: "Asha & Rohan", date: "2027-02-14", venue: "Banquet hall", city: "Mumbai" };
const find = (key: string) => recipients(views).find((r) => r.key === key)!;

beforeEach(() => localStorage.clear());

describe("WhatsApp messages", () => {
  it("makes one message per family, and one for a guest who came alone", () => {
    expect(recipients(views).map((r) => [r.name, r.tables, r.moved])).toEqual([
      ["Dev & Co*", ["2"], false],
      ["Rao family", ["2"], true],
      ["Sharma family", ["2", "10"], false],
    ]);
  });

  it("names someone in each family, so two families called Sharma can be told apart", () => {
    const sharmas = find("family:P1");
    expect(whoIsIn(sharmas)).toBe("Bina Sharma and 1 more");
    expect(whoIsIn({ ...sharmas, guests: ["Guest of Rao family", "Asha"] })).toBe("Asha and 1 more");
    expect(whoIsIn({ ...sharmas, guests: ["Guest of Rao family"] })).toBe("1 guest");
  });

  it("writes the event, and a link that opens on the family", () => {
    const text = messageFor(event, "e-1", find("family:P1"));
    expect(text).toContain("Namaste *Sharma family*,");
    expect(text).toContain("Your seats are ready");
    expect(text).toContain("\u2728 *Asha & Rohan*\n\u{1F4C5} Sun 14 Feb 2027\n\u{1F4CD} Banquet hall, Mumbai\n\n");
    const link = text.match(/http\S+/)![0];
    expect(parseRoute(new URL(link).hash)).toMatchObject({ page: "seat", id: "e-1" });
    expect(new URL(link).hash).toBe("#/events/e-1/seat?family=P1");
  });

  it("tells a family that moved to look again, and never names a table that could go out of date", () => {
    const text = messageFor(event, "e-1", find("family:P2"));
    expect(text).toContain("small change to the seating");
    expect(text).not.toMatch(/table \d/);
  });

  it("leaves out details the event doesn't have", () => {
    const text = messageFor({ name: "Sangeet", date: "", venue: "", city: "" }, "e", oneGuest(views, "A")!);
    expect(text).toContain("Namaste *Asha Sharma*,");
    expect(text).toContain("Your seat is ready");
    expect(text).toContain("\u2728 *Sangeet*\n\n*Find");
  });

  it("survives names with symbols and any language in the link", () => {
    const message = messageFor({ ...event, name: "\u0936\u093e\u0926\u0940 & *Sons* #1" }, "e", find("guest:D"));
    const url = new URL(whatsappUrl(message));
    expect(url.origin).toBe("https://api.whatsapp.com");
    expect(url.hash).toBe("");
    expect(url.searchParams.get("text")).toBe(message);
    expect(message).toContain("*\u0936\u093e\u0926\u0940 & Sons #1*");
  });

  it("sends groups and friends to the page where they type their own name", () => {
    expect(groupMessage(event, "e")).toMatch(/\/seat\n/);
    expect(guestMessage("Asha & Rohan", "e", "10")).toMatch(/I'm at \*table 10\* at \*Asha & Rohan\*![\s\S]*\/seat$/);
  });

  it("remembers what was sent, and asks again only when that family's table changed", () => {
    const shared = { "family:P1": "2,10", "family:P2": "10" };
    rememberShared("e", shared);
    expect(sharedSoFar("e")).toEqual(shared);
    expect(isShared(find("family:P1"), shared)).toBe(true);
    expect(hasNewTable(find("family:P2"), shared)).toBe(true);
    expect(hasNewTable(find("family:P2"), { "family:P2": "2" })).toBe(false);
    expect(hasNewTable(find("family:P2"), {})).toBe(true);
    // A later version, such as a guest's reply, no longer lists the move. The family still has to hear about it.
    const later = recipients(tableViews(request, { ...plan, moved: [] })).find((r) => r.key === "family:P2")!;
    expect(hasNewTable(later, shared)).toBe(true);
    localStorage.setItem("shaadi-seating.shared.v2.e", "{broken");
    expect(sharedSoFar("e")).toEqual({});
  });

  it("asks the families with someone still to answer first, and keeps count of the rest", () => {
    const list: SolveRequest = {
      ...request,
      guests: [
        { id: "A", name: "Asha", partyId: "P1", rsvp: "yes", replied: true },
        { id: "B", name: "Bina", partyId: "P1", rsvp: "no", replied: true },
        { id: "C", name: "Chetan", partyId: "P2", rsvp: "yes" },
        { id: "E", name: "", partyId: "P2" },
        { id: "D", name: "Dev", rsvp: "yes" },
      ],
    };
    const asked = toAsk(list);
    expect(asked.map((r) => [r.name, r.waiting, r.coming, r.notComing])).toEqual([
      ["Rao family", 1, 1, 0],
      ["Sharma family", 0, 1, 1],
    ]);
    const text = askMessage(event, "e-1", asked[0]);
    expect(text).toContain("Who will be joining us?");
    expect(askMessage({ ...event, type: "Wedding", time: "19:00" }, "e-1", asked[0])).toMatch(/joyfully invite[\s\S]*Sun 14 Feb 2027, 7:00 pm onwards[\s\S]*blessings/);
    expect(askMessage(event, "e-1", asked[0], true)).toContain("A gentle reminder");
    expect(text).toContain("#/events/e-1/seat?family=P2");
  });
});
