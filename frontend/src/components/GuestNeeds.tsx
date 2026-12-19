import type { GuestChip } from "../lib/plan";

/** Why a guest sits where they do, as short labels. */
export function needsOf(g: GuestChip, tableName: (id: string) => string = (id) => id): { text: string; tone: string }[] {
  const needs: { text: string; tone: string }[] = [];
  if (g.elderly) needs.push({ text: "Elderly", tone: "warm" });
  if (g.warmthPriority) needs.push({ text: "Warm seat", tone: "warm" });
  if (g.wheelchair) needs.push({ text: "Wheelchair", tone: "blue" });
  for (const name of g.apartFrom) needs.push({ text: `Apart from ${name}`, tone: "red" });
  if (g.pinned) needs.push({ text: "Stays at this table", tone: "grey" });
  if (g.tentative) needs.push({ text: "No reply yet", tone: "grey" });
  if (g.isNew) needs.push({ text: "Just added", tone: "green" });
  if (g.moved) needs.push({ text: `Moved from ${tableName(g.movedFrom ?? "")}`, tone: "blue" });
  return needs;
}

export function GuestNeeds({ guest, tableName }: { guest: GuestChip; tableName?: (id: string) => string }) {
  const needs = needsOf(guest, tableName);
  if (!needs.length) return <span className="mut">None</span>;
  return needs.map((n) => (
    <span key={n.text} className={`badge badge--${n.tone}`}>
      {n.text}
    </span>
  ));
}
