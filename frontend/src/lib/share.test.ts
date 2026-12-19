import { beforeEach, describe, expect, it } from "vitest";
import type { Plan, SolveRequest } from "../api/types";
import { tableViews } from "./plan";
import { parseRoute } from "./route";
import { groupMessage, guestMessage, isShared, messageFor, oneGuest, recipients, rememberShared, sharedSoFar, whatsappUrl, whoIsIn } from "./share";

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
  it("makes one message per family, with people whose table changed first", () => {
    expect(recipients(views).map((r) => [r.name, r.tables, r.moved])).toEqual([
      ["Rao family", ["2"], true],
      ["Dev & Co*", ["2"], false],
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
    expect(text).toContain("Namaste Sharma family,");
    expect(text).toContain("your seats are ready for *Asha & Rohan* on Sun 14 Feb 2027 at Banquet hall, Mumbai");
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
    expect(text).toContain("Namaste Asha Sharma,");
    expect(text).toContain("your seat is ready for *Sangeet*. Find");
  });

  it("survives names with symbols and any language in the link", () => {
    const message = messageFor({ ...event, name: "\u0936\u093e\u0926\u0940 & *Sons* #1" }, "e", find("guest:D"));
    const url = new URL(whatsappUrl(message));
    expect(url.origin).toBe("https://wa.me");
    expect(url.hash).toBe("");
    expect(url.searchParams.get("text")).toBe(message);
    expect(message).toContain("*\u0936\u093e\u0926\u0940 & Sons #1*");
  });

  it("sends groups and friends to the page where they type their own name", () => {
    expect(groupMessage(event, "e")).toMatch(/\/seat\n/);
    expect(guestMessage("Asha & Rohan", "e", "10")).toMatch(/^I'm at table 10 at \*Asha & Rohan\*\.[\s\S]*\/seat$/);
  });

  it("remembers what was opened, and asks again after a later move", () => {
    const shared = { "family:P1": 1, "family:P2": 1 };
    rememberShared("e", shared);
    expect(sharedSoFar("e")).toEqual(shared);
    expect(isShared(find("family:P1"), shared, 2)).toBe(true);
    expect(isShared(find("family:P2"), shared, 2)).toBe(false);
    expect(isShared(find("family:P2"), { "family:P2": 2 }, 2)).toBe(true);
    localStorage.setItem("shaadi-seating.shared.v1.e", "{broken");
    expect(sharedSoFar("e")).toEqual({});
  });
});
