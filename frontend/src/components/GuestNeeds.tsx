import type { GuestChip } from "../lib/plan";
import { Icon } from "./ui";

const PINNED = "Stays at this table";

/** Why a guest sits where they do, as short labels. */
export function needsOf(g: GuestChip, tableName: (id: string) => string = (id) => id): { text: string; tone: string }[] {
  const needs: { text: string; tone: string }[] = [];
  if (g.elderly) needs.push({ text: "Elderly", tone: "warm" });
  if (g.warmthPriority) needs.push({ text: "Warm seat", tone: "warm" });
  if (g.wheelchair) needs.push({ text: "Wheelchair", tone: "blue" });
  for (const name of g.apartFrom) needs.push({ text: `Apart from ${name}`, tone: "red" });
  if (g.pinned) needs.push({ text: PINNED, tone: "grey" });
  if (g.tentative) needs.push({ text: "No reply yet", tone: "grey" });
  if (g.isNew) needs.push({ text: "Just added", tone: "green" });
  if (g.moved) needs.push({ text: `Moved from ${tableName(g.movedFrom ?? "")}`, tone: "blue" });
  return needs;
}

interface Props {
  guest: GuestChip;
  tableName?: (id: string) => string;
  /** Let the solver choose this guest's table again. */
  onUnpin?: () => void;
}

export function GuestNeeds({ guest, tableName, onUnpin }: Props) {
  const needs = needsOf(guest, tableName);
  if (!needs.length) return <span className="mut">None</span>;
  return needs.map((n) =>
    n.text === PINNED && onUnpin ? (
      <button
        key={n.text}
        type="button"
        className={`badge badge--${n.tone} badge--button`}
        aria-label={`${PINNED}. Let ${guest.name} be moved again`}
        title="Let the solver move this guest again"
        onClick={onUnpin}
      >
        {n.text} <Icon name="close" />
      </button>
    ) : (
      <span key={n.text} className={`badge badge--${n.tone}`}>
        {n.text}
      </span>
    ),
  );
}
