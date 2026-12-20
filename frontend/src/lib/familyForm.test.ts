import { describe, expect, it } from "vitest";
import { familyOptions, isStarted, newDraft, newPerson, optionFor, readFamily, withoutGuest } from "./familyForm";

const list = {
  guests: [
    { id: "G0001", name: "Ravi Mehta", partyId: "P001" },
    { id: "G0002", name: "Asha Mehta", partyId: "P002", keepApart: ["G0001"] },
    { id: "G0003", partyId: "P002" },
  ],
  parties: [
    { id: "P001", name: "Mehta family", keepTogether: true },
    { id: "P002", name: "Mehta family", keepTogether: true },
  ],
};
const person = (name: string, rest = {}) => ({ ...newPerson(), name, ...rest });

describe("the family form", () => {
  it("makes a family, with needs, meals and unnamed guests", () => {
    const { guests, parties, problems } = readFamily(
      { family: 'The "Iyers", Chennai', together: false, people: [person("Lakshmi", { elderly: true, meal: "jain" }), newPerson(), person("Dev", { coming: false, apart: "ravi mehta" })], extra: 2 },
      list,
    );
    expect(problems).toEqual([]);
    expect(parties).toEqual([{ id: "P003", name: 'The "Iyers", Chennai', keepTogether: false }]);
    expect(guests.map((g) => [g.id, g.name, g.rsvp])).toEqual([
      ["G0004", "Lakshmi", "yes"],
      ["G0005", "Dev", "pending"],
      ["G0006", undefined, "pending"],
      ["G0007", undefined, "pending"],
    ]);
    expect(guests[0]).toMatchObject({ elderly: true, meal: "jain" });
    expect(guests[1].keepApart).toEqual(["G0001"]);
  });

  it("joins the right one of two families with the same name", () => {
    const options = familyOptions(list);
    expect(options.map((o) => o.label)).toEqual(["Mehta family (Ravi Mehta)", "Mehta family (Asha Mehta and 1 more)"]);
    const added = readFamily({ ...newDraft(), family: options[1].label, people: [person("Tara")] }, list);
    expect(added.parties).toEqual([]);
    expect(added.guests[0].partyId).toBe("P002");
    expect(optionFor("mehta family", options)).toBeUndefined();
  });

  it("says what is missing in plain words", () => {
    const problems = (part: object) => readFamily({ ...newDraft(), ...part }, list).problems[0];
    expect(problems({})).toBe("Type at least one name.");
    expect(problems({ people: [person("", { elderly: true })] })).toMatch(/^Give each person a name/);
    expect(problems({ extra: 1 })).toMatch(/^Give the family a name/);
    expect(problems({ family: "New", people: [person("A"), person("a")] })).toBe("a appears twice in New. Remove one, or give them different names.");
    expect(isStarted(newDraft())).toBe(false);
  });

  it("removes a guest, their keep-apart rule and an empty family", () => {
    const left = withoutGuest(list, "G0001");
    expect(left.parties.map((p) => p.id)).toEqual(["P002"]);
    expect(left.guests[0]).toEqual({ id: "G0002", name: "Asha Mehta", partyId: "P002" });
  });
});
