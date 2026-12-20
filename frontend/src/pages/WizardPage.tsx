import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Guest, Party } from "../api/types";
import type { Upload } from "../components/GuestUpload";
import { Shell } from "../components/Shell";
import { Alert, PageHeader } from "../components/ui";
import { DEFAULT_RULES, type EventInfo, type Rules, type StoredEvent, newEventId, requestOf, saveEvent } from "../lib/events";
import { countGuests } from "../lib/guestList";
import { DEFAULT_HALL, type HallPlan, MAX_TABLES, buildTables, seatCount, stepFreeOf, tableCount } from "../lib/hall";
import { forgetPlan } from "../lib/plans";
import { go, links } from "../lib/route";
import { seatOnArrival } from "./PlanPage";
import { DetailsStep, GuestsStep, HallStep, ReviewStep, RulesStep, STEPS, plural } from "./WizardSteps";

const EMPTY: EventInfo = { name: "", type: "Wedding", date: "", time: "19:00", venue: "", city: "" };
const LAST = STEPS.length - 1;

/** Create an event, or edit one: the same five steps either way. */
export function WizardPage({ event }: { event?: StoredEvent }) {
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(event ? LAST : 0);
  const [info, setInfo] = useState<EventInfo>(() => {
    const { name, type, date, time, venue, city } = event ?? EMPTY;
    return { name, type, date, time, venue, city };
  });
  const [hall, setHall] = useState<HallPlan>(event?.hall ?? DEFAULT_HALL);
  const [rules, setRules] = useState<Rules>(event?.rules ?? DEFAULT_RULES);
  const [list, setList] = useState<{ guests: Guest[]; parties: Party[] }>(() => {
    const request = event && requestOf(event);
    return { guests: request?.guests ?? [], parties: request?.parties ?? [] };
  });
  const [upload, setUpload] = useState<Upload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const counts = useMemo(() => countGuests(list.guests, list.parties), [list]);
  const toSeat = rules.holdPending ? counts.attending : counts.coming;
  const seats = seatCount(hall);

  // A new step starts at its heading, for the eyes and for screen readers.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    window.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>("h1 [tabindex]")?.focus({ preventScroll: true });
  }, [step]);

  function show(next: number) {
    moved.current = true;
    setError(null);
    setStep(next);
    setReached((r) => Math.max(r, next));
  }

  function problemWith(which: number): string | null {
    if (which === 0 && !info.name.trim()) return "Give the event a name.";
    if (which === 1 && tableCount(hall) > MAX_TABLES) return `An event can have up to ${MAX_TABLES} tables.`;
    if (which === 2) {
      if (upload?.list.problems.length) return "Fix the problems in the file first.";
      if (toSeat === 0) return "Choose a guest list with at least one guest to seat.";
    }
    return null;
  }

  function next(e: FormEvent) {
    e.preventDefault();
    if (step < LAST) {
      const problem = problemWith(step);
      return problem ? setError(problem) : show(step + 1);
    }
    // The steps can be visited in any order, so check them all before saving.
    const unfinished = STEPS.findIndex((_, i) => problemWith(i));
    if (unfinished >= 0) {
      show(unfinished);
      return setError(problemWith(unfinished));
    }
    const id = event?.id ?? newEventId(info.name);
    saveEvent({
      ...event,
      ...info,
      name: info.name.trim(),
      id,
      hall,
      rules,
      request: { eventId: id, tables: buildTables(hall), ...list },
      // The old plan no longer matches the list, so don't offer it again.
      saved: undefined,
      blocked: undefined,
    });
    forgetPlan(id);
    seatOnArrival.add(id);
    go(links.plan(id));
  }

  function chooseUpload(chosen: Upload | null) {
    setError(null);
    setUpload(chosen);
    const ready = chosen && chosen.list.problems.length === 0;
    setList(ready ? { guests: chosen.list.guests, parties: chosen.list.parties } : { guests: [], parties: [] });
  }

  const pages: [string, ReactNode][] = [
    ["Name the event and say where it is.", <DetailsStep info={info} onChange={(change) => setInfo({ ...info, ...change })} />],
    [
      "Describe the tables. Warmth and step-free access are worked out from the layout.",
      <HallStep hall={hall} guests={toSeat} onChange={(change) => setHall({ ...hall, ...change })} />,
    ],
    [
      "Upload the guest list. Families, needs and replies are read from its columns.",
      <GuestsStep {...list} counts={counts} upload={upload} onUpload={chooseUpload} />,
    ],
    [
      "Rules are always kept. Preferences are followed as far as possible.",
      <RulesStep
        rules={rules}
        counts={counts}
        seats={seats}
        stepFree={stepFreeOf(hall).length}
        onChange={(change) => setRules({ ...rules, ...change })}
      />,
    ],
    [
      "Check everything, then seat all the guests.",
      <ReviewStep info={info} hall={hall} rules={rules} counts={counts} toSeat={toSeat} onEdit={show} />,
    ],
  ];
  const [description, content] = pages[step];
  const title = event ? "Edit event" : "Create event";

  return (
    <Shell
      crumbs={[{ label: "Events", href: links.events }, ...(event ? [{ label: event.name, href: links.plan(event.id) }] : []), { label: title }]}
    >
      <div className="wizard">
        <nav className="steps" aria-label="Steps">
          <ol>
            {STEPS.map((name, i) => (
              <li
                key={name}
                className={i === step ? "is-current" : i <= reached ? "is-done" : undefined}
                aria-current={i === step ? "step" : undefined}
              >
                <span className="mut">Step {i + 1}</span>
                {i !== step && i <= reached ? (
                  <button type="button" className="link" onClick={() => show(i)}>
                    {name}
                  </button>
                ) : (
                  <span>{name}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <form className="wizard__main" onSubmit={next} noValidate>
          <PageHeader title={STEPS[step]}>{description}</PageHeader>
          {content}
          {step >= 2 && toSeat > seats && (
            <Alert tone="error" title={`${plural(toSeat - seats, "seat")} short`}>
              <p>
                {plural(toSeat, "guest")} need a chair and the hall has {seats}.{" "}
                <button type="button" className="link" onClick={() => show(1)}>
                  Add more tables
                </button>
              </p>
            </Alert>
          )}
          {error && <Alert tone="error" title={error} />}
          <div className="wizard__foot">
            <a className="btn btn--quiet" href={event ? links.plan(event.id) : links.events}>
              Cancel
            </a>
            {step > 0 && (
              <button type="button" className="btn" onClick={() => show(step - 1)}>
                Previous
              </button>
            )}
            <button type="submit" className="btn btn--primary">
              {step < LAST ? "Next" : event ? "Save and seat everyone" : "Create event and seat everyone"}
            </button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
