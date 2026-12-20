import { useState } from "react";
import type { Meal } from "../api/types";
import { MEALS, MEAL_LABELS } from "../lib/meals";
import { errorText } from "../lib/plans";
import { type Reply, reply } from "../lib/replies";
import { MealMark } from "./Meals";
import { Alert, Icon } from "./ui";

export interface Invited {
  id: string;
  name: string;
  reply?: Reply;
  meal?: Meal;
}

interface Props {
  eventId: string;
  people: Invited[];
  /** The seating has been updated: load it again. */
  onSaved: () => Promise<unknown>;
}

const ANSWERS: [Reply, string][] = [
  ["yes", "Coming"],
  ["no", "Not coming"],
];

/** "Are you coming?", for one guest or a whole family. */
export function RsvpCard({ eventId, people, onSaved }: Props) {
  const waiting = people.some((p) => !p.reply);
  const [open, setOpen] = useState(waiting);
  const [chosen, setChosen] = useState<Record<string, Reply>>({});
  const [meals, setMeals] = useState<Record<string, Meal>>({});
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = (p: Invited) => chosen[p.id] ?? p.reply;
  const mealOf = (p: Invited) => meals[p.id] ?? p.meal;
  const eating = people.filter((p) => answer(p) === "yes");
  const answered = people.filter((p) => answer(p) && answer(p) !== p.reply);
  const ordered = eating.filter((p) => mealOf(p) && mealOf(p) !== p.meal);
  const unchanged = answered.length + ordered.length === 0;
  const coming = people.filter((p) => p.reply === "yes").length;
  const alone = people.length === 1;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await reply(
        eventId,
        Object.fromEntries(answered.map((p) => [p.id, answer(p)!])),
        Object.fromEntries(ordered.map((p) => [p.id, mealOf(p)!])),
      );
      await onSaved();
      setChosen({});
      setMeals({});
      setThanks(true);
      setOpen(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    const said = alone
      ? coming
        ? "You are coming."
        : "You can't come."
      : `${coming} coming, ${people.length - coming} not coming.`;
    return (
      <section className="guest__card rsvp rsvp--done" aria-label="Your reply">
        <Icon name="ok" />
        <p role="status">
          <b>{thanks ? "Thank you, the hosts have your reply." : "Your reply"}</b>
          <span className="mut">{said}</span>
        </p>
        <button type="button" className="link" onClick={() => setOpen(true)}>
          Change
        </button>
      </section>
    );
  }

  return (
    <form
      className="guest__card rsvp"
      aria-labelledby="rsvp-title"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <h2 id="rsvp-title">{alone ? "Are you coming?" : "Who is coming?"}</h2>
      {!alone && (
        <div className="rsvp__all">
          <button type="button" className="chip" disabled={busy} onClick={() => setChosen(Object.fromEntries(people.map((p) => [p.id, "yes"])))}>
            All of us are coming
          </button>
          <button type="button" className="chip" disabled={busy} onClick={() => setChosen(Object.fromEntries(people.map((p) => [p.id, "no"])))}>
            None of us can come
          </button>
        </div>
      )}
      {people.map((p) => (
        <fieldset key={p.id} className="rsvp__who" disabled={busy}>
          <legend className={alone ? "sr-only" : undefined}>{p.name}</legend>
          <div className="rsvp__pick">
            {ANSWERS.map(([value, label]) => (
              <label key={value} className={`rsvp__answer rsvp__answer--${value}`}>
                <input
                  type="radio"
                  name={`rsvp-${p.id}`}
                  checked={answer(p) === value}
                  onChange={() => setChosen((c) => ({ ...c, [p.id]: value }))}
                />
                {label}
              </label>
            ))}
          </div>
          {answer(p) === "yes" && (
            <div className="rsvp__meals" role="radiogroup" aria-label={`Meal for ${p.name}`}>
              {MEALS.map((m) => (
                <label key={m} className="rsvp__answer rsvp__meal">
                  <input type="radio" name={`meal-${p.id}`} checked={mealOf(p) === m} onChange={() => setMeals((c) => ({ ...c, [p.id]: m }))} />
                  <MealMark meal={m} quiet /> {MEAL_LABELS[m]}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      ))}
      {eating.length > 1 && (
        <div className="rsvp__all">
          {MEALS.map((m) => (
            <button key={m} type="button" className="chip" disabled={busy} onClick={() => setMeals(Object.fromEntries(eating.map((p) => [p.id, m])))}>
              {MEAL_LABELS[m]} for all of us
            </button>
          ))}
        </div>
      )}
      {error && (
        <Alert tone="error" title="Your reply wasn't saved">
          <p>{error}</p>
        </Alert>
      )}
      <div className="rsvp__send">
        <button type="submit" className="btn btn--primary" disabled={busy || unchanged}>
          {busy && <span className="spin" aria-hidden="true" />}
          {busy ? "Updating the seating" : "Send reply"}
        </button>
        {!waiting && (
          <button
            type="button"
            className="btn btn--quiet"
            disabled={busy}
            onClick={() => {
              setChosen({});
              setMeals({});
              setError(null);
              setOpen(false);
            }}
          >
            Keep my reply
          </button>
        )}
      </div>
    </form>
  );
}
