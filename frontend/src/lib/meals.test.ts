import { expect, it } from "vitest";
import { demoWedding } from "./events";
import { countMeals, mealText, mealsCsv, mealsOf } from "./meals";
import { tableViews } from "./plan";

const request = {
  eventId: "e",
  tables: [
    { id: "T1", name: "Table 1", capacity: 4 },
    { id: "T2", name: "Table 2", capacity: 4 },
    { id: "T3", name: "Table 3", capacity: 4 },
  ],
  guests: [
    { id: "A", name: "Asha", meal: "veg" as const, rsvp: "yes" as const },
    { id: "B", name: "Bina", meal: "jain" as const, rsvp: "yes" as const },
    { id: "C", name: "Chetan", rsvp: "pending" as const },
    { id: "D", name: "Dev", meal: "nonveg" as const, rsvp: "no" as const },
  ],
};

it("counts everyone who will eat, and nobody who declined", () => {
  expect(mealsOf(request)).toEqual({ veg: 1, jain: 1, nonveg: 0, unknown: 1 });
  expect(mealText(mealsOf(request))).toBe("1 veg, 1 Jain, 1 not said");
  expect(mealText(countMeals([{}]))).toBe("Nobody has said yet");
});

it("gives the kitchen one row per table in use, and totals that add up", () => {
  const views = tableViews(request, { assignments: { A: "T1", B: "T1", C: "T2" } } as never);
  expect(mealsCsv(views).replace("\uFEFF", "").trim().split("\r\n")).toEqual([
    "table,veg,jain,non_veg,not_said,total",
    "Table 1,1,1,0,0,2",
    "Table 2,0,0,0,1,1",
    "Total,1,1,0,1,3",
  ]);
});

it("has meals in the demo for everyone who said yes, except plus-ones", () => {
  for (const g of demoWedding.guests) expect(!!g.meal).toBe(g.rsvp === "yes" && !!g.name);
});
