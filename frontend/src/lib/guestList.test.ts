import { describe, expect, it } from "vitest";
import template from "../../../data/templates/guest-list-template.csv?raw";
import { countGuests, decodeText, parseCsv, readGuestList } from "./guestList";

const read = (...rows: string[]) => readGuestList(rows.join("\n"));

describe("parseCsv", () => {
  it("handles quotes, commas, line breaks inside cells and Windows line endings", () => {
    const rows = parseCsv('name,family\r\n"Rao, Asha","The ""Rao""\nfamily"\r\n\r\nRavi,\r\n');
    expect(rows).toEqual([
      { line: 1, cells: ["name", "family"] },
      { line: 2, cells: ["Rao, Asha", 'The "Rao"\nfamily'] },
      { line: 5, cells: ["Ravi", ""] },
    ]);
  });
});

describe("readGuestList", () => {
  it("reads the template people download", () => {
    const { guests, parties, problems } = readGuestList(template);
    expect(problems).toEqual([]);
    expect(guests).toHaveLength(10);
    expect(parties.map((p) => [p.name, p.keepTogether])).toEqual([
      ["Anand family", true],
      ["Bajaj family", true],
      ["College friends", false],
    ]);
    expect(guests[1].keepApart).toEqual([guests[3].id]);
    expect(guests[6].name).toBeUndefined();
    expect(countGuests(guests, parties)).toMatchObject({ invited: 10, coming: 7, pending: 2, declined: 1, elderly: 2, wheelchair: 1 });
  });

  it("accepts Excel's semicolons, a byte order mark, spaced headers and any letter case", () => {
    const { guests, problems } = readGuestList("\uFEFFName;Family;Keep Together;Elderly;RSVP\nAsha;Rao;;YES;Coming\n");
    expect(problems).toEqual([]);
    expect(guests).toEqual([{ id: "G0001", name: "Asha", partyId: "P001", elderly: true, rsvp: "yes" }]);
  });

  it("names the rows of a duplicate guest", () => {
    const { problems } = read("name,family", "Myra Kapoor,Kapoor family", "Dev Kapoor,Kapoor family", "myra  kapoor,Kapoor Family");
    expect(problems).toEqual([
      "Row 4: myra kapoor appears twice in Kapoor Family (rows 2 and 4). Delete one, or give them different names.",
    ]);
  });

  it("reads meals the way people write them", () => {
    const { guests, problems } = read("name,Food", "A,Veg", "B,NON-VEG", "C,non vegetarian", "D,Jain", "E,", "F,fish");
    expect(guests.map((g) => g.meal)).toEqual(["veg", "nonveg", "nonveg", "jain", undefined, undefined]);
    expect(problems).toEqual(['Row 7: meal should be veg, jain or nonveg, not "fish".']);
  });

  it("allows the same name in two families", () => {
    expect(read("name,family", "Aarav Pillai,One", "Aarav Pillai,Two").problems).toEqual([]);
  });

  it("explains values it can't read", () => {
    const { problems } = read("name,family,keep_together,elderly,rsvp", "Asha,Rao,yes,old,yes", "Ravi,Rao,no,no,perhaps");
    expect(problems).toEqual([
      'Row 2: elderly should be yes or no, not "old".',
      "Row 3: Rao has keep_together set to both yes and no (see row 2).",
      'Row 3: rsvp should be yes, pending or no, not "perhaps".',
    ]);
  });

  it("explains keep-apart names that match nobody or too many people", () => {
    const { problems } = read("name,family,keep_apart", "Asha,A,Nobody; Ravi", "Ravi,B,", "Ravi,C,");
    expect(problems).toEqual([
      "Row 2: keep_apart names Nobody, who isn't on the guest list.",
      "Row 2: keep_apart names Ravi, but 2 guests have that name. Make the names different.",
    ]);
  });

  it.each([
    ["", "The file is empty."],
    ["guest list\nAsha", 'The first row must name the columns, and one of them must be "name".'],
    ["name,name\nAsha,Rao", 'The column "name" appears more than once.'],
    ["name\n", "The file has column names but no guests."],
    ["PK\u0003\u0004", "This is an Excel workbook. In Excel, choose Save As, pick CSV, then upload that file."],
  ])("rejects an unusable file: %j", (text, problem) => {
    expect(readGuestList(text).problems).toEqual([problem]);
  });

  it("stops at the API's limit of 2,000 guests", () => {
    const rows = ["name", ...Array.from({ length: 2001 }, (_, i) => `Guest ${i}`)];
    expect(read(...rows).problems[0]).toMatch(/up to 2,000 guests/);
  });

  it("adds to an event: new ids, the same families, and rules about people already invited", () => {
    const existing = { guests: [{ id: "G0001", name: "Ravi Rao", partyId: "P001" }], parties: [{ id: "P001", name: "Rao family" }] };
    const added = readGuestList("name,family,keep_apart\nAsha Rao,rao family,\nUncle,Others,Ravi Rao", existing);
    expect(added.problems).toEqual([]);
    expect(added.guests).toEqual([
      { id: "G0002", name: "Asha Rao", partyId: "P001", rsvp: "pending" },
      { id: "G0003", name: "Uncle", partyId: "P002", rsvp: "pending", keepApart: ["G0001"] },
    ]);
    expect(added.parties.map((p) => p.id)).toEqual(["P002"]);
    expect(readGuestList("name,family\nRavi Rao,Rao family", existing).problems).toEqual([
      "Row 2: Ravi Rao in Rao family is already on this event's guest list.",
    ]);
  });
});

describe("decodeText", () => {
  it("falls back to the Windows code page when the bytes aren't UTF-8", () => {
    expect(decodeText(new Uint8Array([0x52, 0xe9, 0x6d, 0x69]).buffer)).toBe("R\u00e9mi");
    expect(decodeText(new TextEncoder().encode("\u0906\u0936\u093e").buffer as ArrayBuffer)).toBe("\u0906\u0936\u093e");
  });
});
