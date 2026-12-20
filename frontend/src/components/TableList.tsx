import type { TableView } from "../lib/plan";
import { warmthColor } from "../lib/plan";

interface Props {
  tables: TableView[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** Tables that can't be chosen right now, and why. */
  closed?: Map<string, string>;
}

export function TableList({ tables, selected, onSelect, closed }: Props) {
  return (
    <div className="scroll tables">
      <table className="list list--tight">
        <thead>
          <tr>
            <th scope="col">Table</th>
            <th scope="col">Families</th>
            <th scope="col">Warmth</th>
            <th scope="col">Step-free</th>
            <th scope="col">Seats taken</th>
          </tr>
        </thead>
        <tbody>
          {tables.map((t) => (
            <tr key={t.id} data-table={t.id} className={selected === t.id ? "is-found" : undefined}>
              <th scope="row" className="nowrap">
                <button type="button" className="link" aria-pressed={selected === t.id} disabled={closed?.has(t.id)} title={closed?.get(t.id)} onClick={() => onSelect(t.id)}>
                  {t.name}
                </button>
              </th>
              <td>{[...new Set(t.guests.map((g) => g.partyName ?? g.name))].join(", ") || <span className="mut">Empty</span>}</td>
              <td className="nowrap">
                <i className="swatch" style={{ background: warmthColor(t.warmth) }} /> {t.warmth} of 10
              </td>
              <td>{t.accessible ? "Yes" : "No"}</td>
              <td className="nowrap">
                {t.guests.length} of {t.capacity}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
