import { useState } from "react";
import type { TableView } from "../lib/plan";
import { Icon } from "./ui";

interface Props {
  tables: TableView[];
  onFind: (tableId: string, guestId: string) => void;
}

const MAX_RESULTS = 6;

export function GuestFinder({ tables, onFind }: Props) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle
    ? tables.flatMap((table) =>
        table.guests.filter((g) => g.name.toLocaleLowerCase().includes(needle)).map((guest) => ({ guest, table })),
      )
    : [];

  function choose(index: number) {
    const match = matches[index];
    if (!match) return;
    onFind(match.table.id, match.guest.id);
    setQuery("");
  }

  return (
    <form
      className="finder"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        choose(0);
      }}
    >
      <label htmlFor="find-guest">Find a guest</label>
      <Icon name="search" />
      <input
        className="in"
        id="find-guest"
        type="search"
        autoComplete="off"
        placeholder="Search every table"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {needle && (
        <ul>
          {matches.slice(0, MAX_RESULTS).map(({ guest, table }, i) => (
            <li key={guest.id}>
              <button type="button" onClick={() => choose(i)}>
                <span>{guest.name}</span>
                <span className="mut">{table.name}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="finder__note">No seated guest has that name.</li>}
          {matches.length > MAX_RESULTS && (
            <li className="finder__note">{matches.length - MAX_RESULTS} more. Keep typing to narrow it down.</li>
          )}
        </ul>
      )}
    </form>
  );
}
