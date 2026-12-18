import { HEAT_STOPS, warmthColor } from "../lib/plan";
import { type SeatGuest, SeatKey } from "./Seat";

const plain: SeatGuest = {
  elderly: false,
  warmthPriority: false,
  wheelchair: false,
  keepApart: false,
  tentative: false,
  moved: false,
  isNew: false,
};

const SEATS: [SeatGuest, string][] = [
  [{ ...plain, elderly: true }, "Needs warmth"],
  [{ ...plain, wheelchair: true }, "Wheelchair"],
  [{ ...plain, keepApart: true }, "Keep apart"],
  [{ ...plain, tentative: true }, "No reply yet"],
  [{ ...plain, isNew: true }, "Just added"],
  [{ ...plain, moved: true }, "Moved"],
];

const scale = `linear-gradient(to right, ${HEAT_STOPS.map(([w]) => `${warmthColor(w)} ${w * 10}%`).join(", ")})`;

export function Legend() {
  return (
    <div className="legend">
      <ul aria-label="Guest markers">
        {SEATS.map(([guest, label]) => (
          <li key={label}>
            <SeatKey guest={guest} />
            {label}
          </li>
        ))}
      </ul>
      <div className="legend__heat">
        <span>Cold</span>
        <span className="legend__scale" style={{ background: scale }} />
        <span>Warm</span>
      </div>
    </div>
  );
}
