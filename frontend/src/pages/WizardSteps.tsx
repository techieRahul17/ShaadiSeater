import { type ReactNode, useMemo, useState } from "react";
import type { Guest, Party } from "../api/types";
import { type AddBy, AddByTabs, GuestForm } from "../components/GuestForm";
import { GuestUpload, type Upload } from "../components/GuestUpload";
import { Alert, Facts, Icon, Panel, Status } from "../components/ui";
import { EFFORTS, EVENT_TYPES, type Effort, type EventInfo, type Rules, formatDate, placeOf } from "../lib/events";
import { type Draft, countOf } from "../lib/familyForm";
import type { GuestCounts } from "../lib/guestList";
import { HEATING, type HallPlan, MAX_TABLES, buildTables, seatCount, shapeOf, stepFreeOf, tableCount, warmsBy, warmthOf } from "../lib/hall";
import { warmthColor } from "../lib/plan";

export const STEPS = ["Event details", "Hall and tables", "Guests", "Seating rules", "Review and seat"];

const SHOWN_GUESTS = 8;
const SHOWN_PAIRS = 12;

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
    </label>
  );
}

const EVENT_HINTS: Record<string, string> = {
  Wedding: "Ceremony or dinner",
  "Sangeet or mehndi": "Music, dance and henna",
  Reception: "A large hall with many tables",
  Other: "Any seated event",
};

export function DetailsStep({ info, onChange }: { info: EventInfo; onChange: (change: Partial<EventInfo>) => void }) {
  const input = (key: keyof EventInfo, type = "text", placeholder?: string) => (
    <input
      className="in"
      type={type}
      value={info[key]}
      placeholder={placeholder}
      maxLength={80}
      onChange={(e) => onChange({ [key]: e.target.value })}
    />
  );
  return (
    <>
      <Panel title="Event">
        <Field label="Event name">{input("name", "text", "For example, Asha and Rohan's wedding")}</Field>
        <fieldset className="options options--4">
          <legend className="field__label">Event type</legend>
          {EVENT_TYPES.map((t) => (
            <label key={t} className="option">
              <input type="radio" name="type" checked={info.type === t} onChange={() => onChange({ type: t })} />
              <span>
                <b>{t}</b>
                <span className="mut">{EVENT_HINTS[t]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="fields">
          <Field label="Date">{input("date", "date")}</Field>
          <Field label="Guests arrive">{input("time", "time")}</Field>
        </div>
      </Panel>
      <Panel title="Venue">
        <div className="fields">
          <Field label="Venue name">{input("venue")}</Field>
          <Field label="City">{input("city")}</Field>
        </div>
      </Panel>
    </>
  );
}

interface NumberInputProps {
  label: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
}

/** A number box that can be emptied while typing, and settles on a valid number when left. */
function NumberInput({ label, value, max, onChange }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const settle = (text: string) => Math.min(max, Math.max(1, Math.round(Number(text)) || 1));
  return (
    <input
      className="in"
      type="number"
      aria-label={label}
      min={1}
      max={max}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        if (e.target.value) onChange(settle(e.target.value));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

export function HallStep({ hall, guests, onChange }: { hall: HallPlan; guests: number; onChange: (change: Partial<HallPlan>) => void }) {
  const tables = buildTables(hall);
  const { columns } = shapeOf(tables.length);
  const stepFree = stepFreeOf(hall);
  const warmth = warmthOf(hall);
  const line = warmsBy(hall);
  const side = line === "column" ? hall.heat : null;
  // A different number of tables means different rows, so hand-set warmth and access no longer apply.
  const setGroups = (groups: HallPlan["groups"]) =>
    onChange({ groups, ...(tableCount({ ...hall, groups }) !== tables.length && { rowWarmth: undefined, stepFree: undefined }) });
  const toggle = (n: number) => onChange({ stepFree: stepFree.includes(n) ? stepFree.filter((x) => x !== n) : [...stepFree, n] });

  return (
    <div className="split">
      <div className="stack">
        <Panel title="Tables" description="Group tables of the same size. Numbers run from the door to the far wall.">
          <div className="groups">
            <div className="groups__row groups__head" aria-hidden="true">
              <span>Seats per table</span>
              <span>Number of tables</span>
            </div>
            {hall.groups.map((g, i) => {
              const change = (part: Partial<typeof g>) => setGroups(hall.groups.map((old, j) => (j === i ? { ...old, ...part } : old)));
              return (
                <div key={i} className="groups__row">
                  <NumberInput label={`Seats per table, group ${i + 1}`} value={g.seats} max={20} onChange={(seats) => change({ seats })} />
                  <NumberInput
                    label={`Number of tables, group ${i + 1}`}
                    value={g.tables}
                    max={MAX_TABLES}
                    onChange={(n) => change({ tables: n })}
                  />
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Remove group ${i + 1}`}
                    disabled={hall.groups.length === 1}
                    onClick={() => setGroups(hall.groups.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </div>
              );
            })}
          </div>
          <div className="acts">
            <button type="button" className="btn" onClick={() => setGroups([...hall.groups, { seats: 10, tables: 4 }])}>
              <Icon name="add" /> Add table group
            </button>
            <p className="mut" role="status">
              <b>
                {plural(tables.length, "table")}, {plural(seatCount(hall), "seat")}
              </b>
              {guests > 0 && ` for ${plural(guests, "guest")}`}
            </p>
          </div>
        </Panel>

        <Panel title="Hall layout">
          <div className="fields">
            <Field label="Entrance">
              <select className="in" value={hall.entrance} onChange={(e) => onChange({ entrance: e.target.value as HallPlan["entrance"] })}>
                <option value="left">Front, on the left</option>
                <option value="centre">Front, in the middle</option>
                <option value="right">Front, on the right</option>
              </select>
            </Field>
            <Field label="Heating">
              <select
                className="in"
                value={hall.heat}
                onChange={(e) => onChange({ heat: e.target.value as HallPlan["heat"], rowWarmth: undefined })}
              >
                {Object.entries(HEATING).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <details className="more">
            <summary>Set the warmth of each {line}</summary>
            <p className="mut">{line === "column" && "Column 1 is on the left. "}0 is the coldest and 10 the warmest. Elders sit at 7 or more where possible.</p>
            <div className="rows">
              {warmth.map((w, r) => (
                <label key={r}>
                  <span>
                    {line === "row" ? "Row" : "Column"} {r + 1}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    value={w}
                    onChange={(e) => onChange({ rowWarmth: warmth.map((v, j) => (j === r ? Number(e.target.value) : v)) })}
                  />
                  <output>{w}</output>
                </label>
              ))}
            </div>
          </details>
        </Panel>

        <Panel
          title="Step-free tables"
          count={stepFree.length}
          description="Wheelchair users are only ever seated at these tables. Select a number to add or remove it."
        >
          <div className="chips">
            {tables.map((t, i) => (
              <button
                key={t.id}
                type="button"
                className="chip"
                aria-pressed={stepFree.includes(i + 1)}
                aria-label={t.name}
                onClick={() => toggle(i + 1)}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Preview" className="side">
        <div className="preview">
          <span className={`preview__door preview__door--${hall.entrance}`}>Door</span>
          <div className={`preview__room${side ? ` preview__room--${side}` : ""}`}>
          <div className="preview__grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {tables.map((t, i) => (
              <span
                key={t.id}
                className={t.accessible ? "is-step-free" : undefined}
                style={{ background: warmthColor(t.warmth ?? 5), width: `${Math.min(100, 52 + t.capacity * 3)}%` }}
                title={`${t.name}: ${t.capacity} seats, warmth ${t.warmth}`}
              >
                {columns <= 12 && i + 1}
              </span>
            ))}
          </div>
          {hall.heat !== "even" && <span className="preview__fire">Fireplace</span>}
          </div>
        </div>
        <p className="mut">A blue ring marks a step-free table. Larger circles have more seats.</p>
      </Panel>
    </div>
  );
}

function Reply({ rsvp }: { rsvp: Guest["rsvp"] }) {
  if (rsvp === "no") return <span className="mut">Declined</span>;
  return rsvp === "yes" ? (
    <Status tone="ok" icon="ok">
      Coming
    </Status>
  ) : (
    <Status tone="quiet" icon="clock">
      No reply yet
    </Status>
  );
}

interface GuestsStepProps {
  guests: Guest[];
  parties: Party[];
  counts: GuestCounts;
  upload: Upload | null;
  onUpload: (upload: Upload | null) => void;
  draft: Draft;
  problems: string[];
  onDraft: (draft: Draft) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}

export function GuestsStep({ guests, parties, counts, upload, onUpload, draft, problems, onDraft, onAdd, onRemove }: GuestsStepProps) {
  const [by, setBy] = useState<AddBy>("form");
  const [all, setAll] = useState(false);
  const shown = all ? guests : guests.slice(0, SHOWN_GUESTS);
  const typed = countOf(draft);
  const existing = useMemo(() => ({ guests, parties }), [guests, parties]);
  const names = new Map(guests.map((g) => [g.id, g.name ?? "Unnamed guest"]));
  const families = new Map(parties.map((p) => [p.id, p.name]));
  const unnamed = guests.filter((g) => !g.name).length;
  return (
    <>
      <Panel title="Guest list">
        <AddByTabs by={by} onChange={setBy} />
        {by === "form" ? (
          <>
            <GuestForm existing={existing} draft={draft} problems={problems} onChange={onDraft} />
            <div className="acts">
              <button type="button" className="btn btn--primary" disabled={typed === 0} onClick={onAdd}>
                {typed ? `Add ${plural(typed, "guest")} to the list` : "Add to the list"}
              </button>
              <p className="mut" role="status">
                {guests.length > 0 && `${plural(guests.length, "guest")} on the list so far.`}
              </p>
            </div>
          </>
        ) : (
          <>
            {!upload && guests.length > 0 && (
              <p className="mut">This event has {plural(guests.length, "guest")}. A new file replaces them all.</p>
            )}
            <GuestUpload upload={upload} onChange={onUpload} />
          </>
        )}
        {unnamed > 0 && (
          <Alert tone="info">
            <p>
              {plural(unnamed, "guest has", "guests have")} no name yet. Their seats are held, and they appear as "Guest of" their family.
            </p>
          </Alert>
        )}
      </Panel>
      {guests.length > 0 && (
        <>
          <Panel title="What we found">
            <Facts
              items={[
                ["Coming", counts.coming],
                ["No reply yet", counts.pending],
                ["Declined", counts.declined],
                ["Families and groups", `${counts.parties}, ${counts.together} sit together`],
                ["Elderly", counts.elderly],
                ["Asked for a warm seat", counts.warm],
                ["Wheelchair users", counts.wheelchair],
                ["Kept apart", plural(counts.pairs.length, "pair")],
              ]}
            />
            {counts.pairs.length > 0 && (
              <ul className="pairs">
                {counts.pairs.slice(0, SHOWN_PAIRS).map(([a, b]) => (
                  <li key={a + b}>
                    <span className="token">{names.get(a)}</span> and <span className="token">{names.get(b)}</span>
                  </li>
                ))}
                {counts.pairs.length > SHOWN_PAIRS && <li className="mut">and {counts.pairs.length - SHOWN_PAIRS} more</li>}
              </ul>
            )}
          </Panel>
          <Panel title="Guests" count={guests.length}>
            <div className="scroll">
              <table className="list">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Family</th>
                    <th scope="col">Needs</th>
                    <th scope="col">Reply</th>
                    <th scope="col" className="list__act">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((g) => (
                    <tr key={g.id}>
                      <th scope="row">{names.get(g.id)}</th>
                      <td>{families.get(g.partyId ?? "") ?? "-"}</td>
                      <td>
                        {g.elderly && <span className="badge badge--warm">Elderly</span>}
                        {g.warmthPriority && <span className="badge badge--warm">Warm seat</span>}
                        {g.wheelchair && <span className="badge badge--blue">Wheelchair</span>}
                        {!g.elderly && !g.warmthPriority && !g.wheelchair && <span className="mut">None</span>}
                      </td>
                      <td>
                        <Reply rsvp={g.rsvp} />
                      </td>
                      <td className="list__act">
                        <button type="button" className="iconbtn" aria-label={`Remove ${names.get(g.id)} from the list`} title="Remove" onClick={() => onRemove(g.id)}>
                          <Icon name="close" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {guests.length > SHOWN_GUESTS && (
              <p className="mut">
                Showing {all ? "all" : `the first ${SHOWN_GUESTS} of`} {guests.length}.{" "}
                <button type="button" className="link" onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : "Show all"}
                </button>
              </p>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

interface RulesStepProps {
  rules: Rules;
  counts: GuestCounts;
  seats: number;
  stepFree: number;
  onChange: (change: Partial<Rules>) => void;
}

export function RulesStep({ rules, counts, seats, stepFree, onChange }: RulesStepProps) {
  const fixed: [string, string][] = [
    ["No table over capacity", `${plural(seats, "seat")} in the hall`],
    ["Families stay together", `${plural(counts.together, "family or group", "families or groups")} marked to sit together`],
    ["Keep-apart pairs never share a table", plural(counts.pairs.length, "pair")],
    ["Wheelchair users at step-free tables", `${plural(counts.wheelchair, "guest")}, ${plural(stepFree, "table")}`],
  ];
  const preferences: ["warmSeats" | "holdPending", string, string][] = [
    ["warmSeats", "Warm seats for elders and anyone who asked", "Tables with warmth 7 or more, away from the door."],
    [
      "holdPending",
      "Hold seats for guests who haven't replied",
      `${plural(counts.pending, "guest")}. Turn this off to seat only the people who said yes.`,
    ],
  ];
  return (
    <>
      <Panel title="Always kept" description="If these can't all be met, you'll see exactly why before anything is saved.">
        <ul className="rules">
          {fixed.map(([title, detail]) => (
            <li key={title}>
              <Icon name="lock" />
              <span>
                <b>{title}</b>
                <span className="mut">{detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Preferences">
        {preferences.map(([key, title, detail]) => (
          <label key={key} className="toggle">
            <input type="checkbox" role="switch" checked={rules[key]} onChange={(e) => onChange({ [key]: e.target.checked })} />
            <i />
            <span>
              <b>{title}</b>
              <span className="mut">{detail}</span>
            </span>
          </label>
        ))}
      </Panel>
      <Panel title="Search effort">
        <fieldset className="options options--3">
          <legend className="sr-only">Search effort</legend>
          {(Object.keys(EFFORTS) as Effort[]).map((key) => (
            <label key={key} className="option">
              <input type="radio" name="effort" checked={rules.effort === key} onChange={() => onChange({ effort: key })} />
              <span>
                <b>{EFFORTS[key].label}</b>
                <span className="mut">{EFFORTS[key].detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Panel>
    </>
  );
}

interface ReviewStepProps {
  info: EventInfo;
  hall: HallPlan;
  rules: Rules;
  counts: GuestCounts;
  toSeat: number;
  onEdit: (step: number) => void;
}

export function ReviewStep({ info, hall, rules, counts, toSeat, onEdit }: ReviewStepProps) {
  const preferences = [rules.warmSeats && "Warm seats", rules.holdPending && "Hold seats for late replies"].filter(Boolean);
  const sections: [string, ReactNode][][] = [
    [
      ["Event", info.name],
      ["Type", info.type],
      ["Date", info.date ? `${formatDate(info.date)}${info.time && `, ${info.time}`}` : "No date yet"],
      ["Venue", placeOf(info)],
    ],
    [
      ["Tables", hall.groups.map((g) => `${g.tables} with ${plural(g.seats, "seat")}`).join(", ")],
      ["Seats", seatCount(hall)],
      ["Step-free tables", stepFreeOf(hall).length],
      ["Heating", HEATING[hall.heat]],
    ],
    [
      ["To seat", plural(toSeat, "guest")],
      ["Families and groups", counts.parties],
      ["Needs", `${counts.elderly} elderly, ${counts.warm} warm seat, ${counts.wheelchair} wheelchair`],
      ["Kept apart", plural(counts.pairs.length, "pair")],
    ],
    [
      ["Always kept", "4 rules"],
      ["Preferences", preferences.join(", ") || "None"],
      ["Search effort", EFFORTS[rules.effort].label],
    ],
  ];
  return sections.map((items, i) => (
    <Panel
      key={STEPS[i]}
      title={STEPS[i]}
      actions={
        <button type="button" className="btn" aria-label={`Edit ${STEPS[i].toLowerCase()}`} onClick={() => onEdit(i)}>
          <Icon name="edit" /> Edit
        </button>
      }
    >
      <Facts items={items} />
    </Panel>
  ));
}
