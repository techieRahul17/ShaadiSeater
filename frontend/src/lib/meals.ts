import type { Meal, SolveRequest } from "../api/types";
import { toCsv } from "./guestList";
import type { TableView } from "./plan";

export const MEALS: readonly Meal[] = ["veg", "jain", "nonveg"];
export const MEAL_LABELS: Record<Meal, string> = { veg: "Veg", jain: "Jain", nonveg: "Non-veg" };

/** Guests by meal. "unknown" is everyone who hasn't said, including plus-ones without a name. */
export type MealCounts = Record<Meal | "unknown", number>;

export function countMeals(guests: { meal?: Meal | null }[]): MealCounts {
  const counts: MealCounts = { veg: 0, jain: 0, nonveg: 0, unknown: 0 };
  for (const g of guests) counts[g.meal ?? "unknown"] += 1;
  return counts;
}

/** Everyone who will eat, seated yet or not. */
export const mealsOf = (request: SolveRequest) => countMeals(request.guests.filter((g) => g.rsvp !== "no"));

/** "7 veg, 2 Jain, 1 not said" */
export function mealText(counts: MealCounts): string {
  const said = MEALS.filter((m) => counts[m]).map((m) => `${counts[m]} ${m === "jain" ? "Jain" : MEAL_LABELS[m].toLowerCase()}`);
  if (!said.length) return "Nobody has said yet";
  return [...said, ...(counts.unknown ? [`${counts.unknown} not said`] : [])].join(", ");
}

/** One row per table, with the totals last. */
export function mealsCsv(views: TableView[]): string {
  const row = (name: string, guests: TableView["guests"]) => {
    const c = countMeals(guests);
    return [name, c.veg, c.jain, c.nonveg, c.unknown, guests.length];
  };
  const seated = views.filter((t) => t.guests.length);
  return toCsv([
    ["table", "veg", "jain", "non_veg", "not_said", "total"],
    ...seated.map((t) => row(t.name, t.guests)),
    row("Total", seated.flatMap((t) => t.guests)),
  ]);
}
