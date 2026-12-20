import { type KeyboardEvent, useId, useMemo, useRef } from "react";
import type { Guest, Meal, Party } from "../api/types";
import { type Draft, MAX_EXTRA, type Person, familyOptions, newPerson, optionFor } from "../lib/familyForm";
import { Alert, Icon } from "./ui";

export type AddBy = "form" | "file";

export function AddByTabs({ by, onChange }: { by: AddBy; onChange: (by: AddBy) => void }) {
  return (
    <div className="tabs" role="group" aria-label="How to add guests">
      <button type="button" aria-pressed={by === "form"} onClick={() => onChange("form")}>
        Fill in a form
      </button>
      <button type="button" aria-pressed={by === "file"} onClick={() => onChange("file")}>
        Upload a file
      </button>
    </div>
  );
}

const NEEDS: ["elderly" | "warm" | "wheelchair", string][] = [
  ["elderly", "Elderly"],
  ["warm", "Warm seat"],
  ["wheelchair", "Wheelchair"],
];

interface Props {
  existing: { guests: Guest[]; parties?: Party[] };
  draft: Draft;
  problems: string[];
  onChange: (draft: Draft) => void;
}

/** One family at a time: who they are, what they need, and what they eat. */
export function GuestForm({ existing, draft, problems, onChange }: Props) {
  const id = useId();
  const people = useRef<HTMLOListElement>(null);
  const options = useMemo(() => familyOptions(existing), [existing]);
  const names = useMemo(() => [...new Set(existing.guests.flatMap((g) => g.name ?? []))].sort(), [existing]);
  const joins = optionFor(draft.family, options);

  const change = (i: number, part: Partial<Person>) => onChange({ ...draft, people: draft.people.map((p, j) => (j === i ? { ...p, ...part } : p)) });

  function add() {
    onChange({ ...draft, people: [...draft.people, newPerson()] });
    requestAnimationFrame(() => people.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus());
  }

  // Enter goes on to the next person. It must not send the page the form sits on.
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || e.target.type === "checkbox") return;
    e.preventDefault();
    if (e.target.dataset.name && e.target.value.trim()) add();
  }

  return (
    <div className="gform" onKeyDown={onKey}>
      <div className="gform__family">
        <label className="field">
          <span className="field__label">Family or group</span>
          <input
            className="in"
            list={`${id}-families`}
            autoComplete="off"
            maxLength={80}
            placeholder="For example, Iyer family"
            value={draft.family}
            aria-describedby={`${id}-family`}
            onChange={(e) => onChange({ ...draft, family: e.target.value })}
          />
          <datalist id={`${id}-families`}>
            {options.map((o) => (
              <option key={o.id} value={o.label} />
            ))}
          </datalist>
        </label>
        <p className="mut" id={`${id}-family`}>
          {joins
            ? `Joins ${joins.who}, already on the list.`
            : draft.family.trim()
              ? "A new family."
              : "Leave this empty for people who come on their own."}
        </p>
      </div>

      <ol className="gform__people" ref={people}>
        {draft.people.map((p, i) => {
          const who = p.name.trim() || `person ${i + 1}`;
          return (
            <li key={i}>
              <div className="gform__line">
                <label className="field">
                  <span className="field__label">Name</span>
                  <input
                    className="in"
                    data-name="1"
                    autoComplete="off"
                    maxLength={80}
                    aria-label={`Name of person ${i + 1}`}
                    value={p.name}
                    onChange={(e) => change(i, { name: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field__label">Meal</span>
                  <select className="in" aria-label={`Meal for ${who}`} value={p.meal} onChange={(e) => change(i, { meal: e.target.value as Meal | "" })}>
                    <option value="">Not said yet</option>
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field__label">Reply</span>
                  <select
                    className="in"
                    aria-label={`Reply from ${who}`}
                    value={p.coming ? "yes" : "pending"}
                    onChange={(e) => change(i, { coming: e.target.value === "yes" })}
                  >
                    <option value="yes">Coming</option>
                    <option value="pending">No reply yet</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="iconbtn"
                  aria-label={`Remove ${who}`}
                  title="Remove"
                  disabled={draft.people.length === 1}
                  onClick={() => onChange({ ...draft, people: draft.people.filter((_, j) => j !== i) })}
                >
                  <Icon name="close" />
                </button>
              </div>
              <div className="gform__line gform__line--needs">
                <div className="chips" role="group" aria-label={`Needs of ${who}`}>
                  {NEEDS.map(([need, label]) => (
                    <button key={need} type="button" className="chip" aria-pressed={p[need]} onClick={() => change(i, { [need]: !p[need] })}>
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  className="in"
                  list={`${id}-names`}
                  autoComplete="off"
                  placeholder="Keep apart from (optional)"
                  aria-label={`Keep ${who} apart from`}
                  value={p.apart}
                  onChange={(e) => change(i, { apart: e.target.value })}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <datalist id={`${id}-names`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <div className="gform__more">
        <button type="button" className="btn" onClick={add}>
          <Icon name="add" /> Add another person
        </button>
        <label>
          <span>Guests with no name yet</span>
          <input
            className="in"
            type="number"
            min={0}
            max={MAX_EXTRA}
            value={draft.extra}
            onChange={(e) => onChange({ ...draft, extra: Math.min(MAX_EXTRA, Math.max(0, Math.round(Number(e.target.value)) || 0)) })}
          />
        </label>
        {!joins && draft.family.trim() && (
          <label>
            <input type="checkbox" checked={draft.together} onChange={(e) => onChange({ ...draft, together: e.target.checked })} />
            <span>Seat them at one table</span>
          </label>
        )}
      </div>

      {problems.length > 0 && (
        <Alert tone="error" title={problems.length === 1 ? "1 thing to fix" : `${problems.length} things to fix`}>
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}
