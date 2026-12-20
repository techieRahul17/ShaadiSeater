import type { Meal } from "../api/types";
import { saveFile } from "../lib/guestList";
import { MEALS, MEAL_LABELS, type MealCounts, countMeals, mealsCsv } from "../lib/meals";
import type { TableView } from "../lib/plan";
import { Icon, Modal } from "./ui";

/** The mark on Indian food packs: a green dot for veg, a brown triangle for non-veg. Jain is a green J. */
export function MealMark({ meal, quiet }: { meal: Meal; quiet?: boolean }) {
  return (
    <svg className={`meal meal--${meal}`} viewBox="0 0 16 16" {...(quiet ? { "aria-hidden": true } : { role: "img", "aria-label": MEAL_LABELS[meal] })}>
      {!quiet && <title>{MEAL_LABELS[meal]}</title>}
      <rect x="1" y="1" width="14" height="14" rx="2" />
      {meal === "veg" && <circle cx="8" cy="8" r="3.6" />}
      {meal === "nonveg" && <path d="M8 4 12 11.5H4z" />}
      {meal === "jain" && (
        <text x="8" y="12">
          J
        </text>
      )}
    </svg>
  );
}

/** The whole hall in one line, for the plan summary. */
export function MealSummary({ counts, onOpen }: { counts: MealCounts; onOpen?: () => void }) {
  return (
    <div className="meals" role="group" aria-label="Meals">
      <b>Meals</b>
      {MEALS.some((m) => counts[m]) ? (
        <>
          {MEALS.map((m) => (
            <span key={m} className="meals__one">
              <MealMark meal={m} quiet /> {counts[m]} {MEAL_LABELS[m]}
            </span>
          ))}
          {counts.unknown > 0 && <span className="mut">{counts.unknown} not said yet</span>}
          {onOpen && (
            <button type="button" className="link" onClick={onOpen}>
              See by table
            </button>
          )}
        </>
      ) : (
        <span className="mut">No choices yet. Guests pick theirs when they reply on WhatsApp, or add a meal column to the guest list.</span>
      )}
    </div>
  );
}

/** Plates to send to each table. Also the body of the printed kitchen sheet. */
export function MealTable({ tables, totals }: { tables: TableView[]; totals?: MealCounts }) {
  const cell = (n: number) => n || <span className="mut">0</span>;
  return (
    <table className="list list--tight list--meals">
      <thead>
        <tr>
          <th scope="col">Table</th>
          {MEALS.map((m) => (
            <th key={m} scope="col">
              <MealMark meal={m} quiet /> {MEAL_LABELS[m]}
            </th>
          ))}
          <th scope="col">Not said</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {tables.map((t) => {
          const c = countMeals(t.guests);
          return (
            <tr key={t.id}>
              <th scope="row">{t.name}</th>
              {MEALS.map((m) => (
                <td key={m}>{cell(c[m])}</td>
              ))}
              <td>{cell(c.unknown)}</td>
              <td>{t.guests.length}</td>
            </tr>
          );
        })}
      </tbody>
      {totals && (
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {MEALS.map((m) => (
              <td key={m}>{totals[m]}</td>
            ))}
            <td>{totals.unknown}</td>
            <td>{totals.veg + totals.jain + totals.nonveg + totals.unknown}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

export function MealsDialog({ name, views, printHref, onClose }: { name: string; views: TableView[]; printHref: string; onClose: () => void }) {
  const seated = views.filter((t) => t.guests.length);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "event";
  return (
    <Modal
      title="Meals by table"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={() => saveFile(`${slug}-meals.csv`, mealsCsv(views))}>
            <Icon name="download" /> Spreadsheet (CSV)
          </button>
          <a className="btn btn--primary" href={printHref}>
            <Icon name="print" /> Kitchen sheet
          </a>
        </>
      }
    >
      <p className="mut">How many of each plate go to each table. It follows every change to the seating.</p>
      <div className="scroll">
        <MealTable tables={seated} totals={countMeals(seated.flatMap((t) => t.guests))} />
      </div>
    </Modal>
  );
}
