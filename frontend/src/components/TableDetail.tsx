import type { TableView } from "../lib/plan";
import type { Grab } from "../lib/useGuestDrag";
import { countMeals, mealText } from "../lib/meals";
import { MealMark } from "./Meals";
import { GuestNeeds } from "./GuestNeeds";
import { Facts, Icon } from "./ui";

const ZONES: Record<string, string> = {
  door: "By the door",
  fireplace: "By the fireplace",
  stage: "Near the stage",
  hall: "Main hall",
};

const feel = (warmth: number) => (warmth >= 7 ? "warm" : warmth >= 4 ? "mild" : "cold");

/** "Sharma family (groom's grandparents)" is too long for a narrow column. */
const shortFamily = (name?: string) => name?.replace(/\s*\(.*\)$/, "").replace(/ family$/i, "") ?? "-";

interface Props {
  table: TableView;
  highlightedGuest?: string | null;
  tableName?: (id: string) => string;
  printHref?: string;
  onClose?: () => void;
  onGrab?: Grab;
  onMove?: (guestId: string) => void;
  onUnpin?: (guestId: string) => void;
}

export function TableDetail({ table, highlightedGuest, tableName, printHref, onClose, onGrab, onMove, onUnpin }: Props) {
  // Families in a block, so it is easy to see who sits together.
  const order = [...new Set(table.guests.map((g) => g.partyId))];
  const guests = [...table.guests].sort((a, b) => order.indexOf(a.partyId) - order.indexOf(b.partyId));
  return (
    <section className="detail" aria-label={`${table.name} details`}>
      <div className="detail__head">
        <h2>
          {table.name} <span className="count">({table.guests.length})</span>
        </h2>
        {printHref && table.guests.length > 0 && (
          <a className="with-icon" href={printHref}>
            Print card <Icon name="print" />
          </a>
        )}
        {onClose && (
          <button type="button" className="iconbtn" aria-label="Close table details" onClick={onClose}>
            <Icon name="close" />
          </button>
        )}
      </div>
      <Facts
        columns={2}
        items={[
          ["Warmth", `${table.warmth} of 10, ${feel(table.warmth)}`],
          ["Seats", `${table.guests.length} of ${table.capacity} taken`],
          ["Zone", ZONES[table.zone] ?? "Main hall"],
          ["Step-free", table.accessible ? "Yes" : "No"],
          ...(table.guests.some((g) => g.meal) ? [["Meals", mealText(countMeals(table.guests))] as [string, string]] : []),
        ]}
      />
      {guests.length > 0 && (
        <div className="scroll">
          <table className="list list--tight">
            <thead>
              <tr>
                <th scope="col">Guest</th>
                <th scope="col">Family</th>
                <th scope="col">Needs</th>
                {onMove && (
                  <th scope="col">
                    <span className="sr-only">Move</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {guests.map((g) => (
                <tr
                  key={g.id}
                  className={[highlightedGuest === g.id && "is-found", onGrab && "is-grab"].filter(Boolean).join(" ") || undefined}
                  onPointerDown={onGrab && ((e) => onGrab(e, g.id))}
                >
                  <th scope="row">
                    {g.name}
                    {g.meal && (
                      <>
                        {"\u00a0"}
                        <MealMark meal={g.meal} />
                      </>
                    )}
                  </th>
                  <td title={g.partyName}>{shortFamily(g.partyName)}</td>
                  <td>
                    <GuestNeeds guest={g} tableName={tableName} onUnpin={onUnpin && (() => onUnpin(g.id))} />
                  </td>
                  {onMove && (
                    <td className="list__act">
                      <button type="button" className="iconbtn" aria-label={`Move ${g.name}`} title="Move to another table" onClick={() => onMove(g.id)}>
                        <Icon name="move" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
