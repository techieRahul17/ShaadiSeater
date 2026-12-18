import type { GuestChip } from "../lib/plan";

export type SeatGuest = Pick<
  GuestChip,
  "elderly" | "warmthPriority" | "wheelchair" | "keepApart" | "tentative" | "moved" | "isNew"
>;

const R = 7.5;

export function seatClass(g: SeatGuest): string {
  const c = ["seat"];
  if (g.elderly || g.warmthPriority) c.push("seat--warm");
  if (g.wheelchair) c.push("seat--wheel");
  if (g.keepApart) c.push("seat--apart");
  if (g.tentative) c.push("seat--tentative");
  if (g.moved) c.push("seat--moved");
  if (g.isNew) c.push("seat--new");
  return c.join(" ");
}

/** One guest, drawn around (0, 0). Shape and fill say what they need; the ring says what changed. */
export function SeatMark({ guest }: { guest: SeatGuest }) {
  return (
    <>
      {(guest.moved || guest.isNew) && <circle className="seat__ring" r={R + 3} />}
      {guest.wheelchair ? (
        <rect className="seat__body" x={-R} y={-R} width={2 * R} height={2 * R} rx={2.5} />
      ) : guest.keepApart ? (
        <rect className="seat__body" x={-6.5} y={-6.5} width={13} height={13} rx={1.5} transform="rotate(45)" />
      ) : (
        <circle className="seat__body" r={R} />
      )}
    </>
  );
}

/** The same marker outside the floor plan, for the legend and guest lists. */
export function SeatKey({ guest }: { guest: SeatGuest }) {
  return (
    <svg viewBox="-12 -12 24 24" className="key" aria-hidden="true">
      <g className={seatClass(guest)}>
        <SeatMark guest={guest} />
      </g>
    </svg>
  );
}
