import { useEffect, useRef, useState } from "react";
import { solveAndWait } from "../api/client";
import type { Plan, Table } from "../api/types";
import { SURPRISES, type Surprise, audit, rescue, sinceThen } from "../lib/nightTest";
import { countMoves, moveGroups, readableMessage, signatureChecks, tableViews } from "../lib/plan";
import { type LoadedPlan, errorText, options } from "../lib/plans";
import { recordRun } from "../lib/runs";
import { FloorView } from "./FloorView";
import { Stage } from "./Stage";
import { Icon, Status } from "./ui";

interface Step {
  surprise: Surprise;
  state: "solving" | "fixed" | "refused";
  said?: string;
  seconds?: number;
}

const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
const READ = 2200; // long enough to read what happened and see who moved
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const asSeated = (plan: Plan): Plan => ({ ...plan, moved: [], newlySeated: [] });

/** The night goes wrong several times, on a copy of the plan, and the real solver has to cope each time. */
export function NightTest({ name, current, onClose }: { name: string; current: LoadedPlan; onClose: () => void }) {
  const [start] = useState(current);
  const [steps, setSteps] = useState<Step[]>([]);
  const [hall, setHall] = useState({ request: start.request, plan: asSeated(start.plan) });
  const [gone, setGone] = useState<Table[]>([]);
  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stopped = false;
    async function night() {
      let request = start.request;
      let seats = start.plan.assignments;
      await pause(900);
      for (const make of SURPRISES) {
        if (stopped) return;
        const surprise = make(request, seats);
        if (!surprise) continue;
        setSteps((s) => [...s, { surprise, state: "solving" }]);
        const began = performance.now();
        const asked = rescue(surprise, seats);
        const result = await solveAndWait(asked, { ...options(), pollIntervalMs: 500 });
        const seconds = (performance.now() - began) / 1000;
        recordRun({ event: name, what: "Wedding night test", guests: asked.guests.filter((g) => g.rsvp !== "no").length, seconds }, result);
        if (stopped) return;
        let outcome: Partial<Step>;
        if (result.status === "SOLVED" && result.plan) {
          const plan = sinceThen(result.plan, seats);
          request = surprise.request;
          seats = plan.assignments;
          const changed = plan.moved.length ? `${guests(plan.moved.length)} changed table.` : "Nobody changed table.";
          outcome = { state: "fixed", seconds, said: `${plan.newlySeated.length ? `${plan.newlySeated.length} seated. ` : ""}${changed}` };
          setHall({ request, plan });
          const table = surprise.broken;
          if (table) setGone((g) => [...g, table]);
        } else if (result.problems?.length) {
          outcome = { state: "refused", seconds, said: `No plan can work, so nothing changed. ${readableMessage(result.problems[0], asked)}` };
        } else throw new Error("The solver stopped unexpectedly. Your saved plan hasn't changed.");
        setSteps((s) => [...s.slice(0, -1), { ...s[s.length - 1], ...outcome }]);
        await pause(READ);
      }
      if (!stopped) setOver(true);
    }
    night().catch((e) => {
      if (stopped) return;
      setError(errorText(e));
      setSteps((s) => s.filter((x) => x.state !== "solving"));
    });
    return () => {
      stopped = true;
    };
  }, [round, start, name]);

  useEffect(() => {
    if (steps.length) bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [steps, over]);

  function again() {
    setSteps([]);
    setHall({ request: start.request, plan: asSeated(start.plan) });
    setGone([]);
    setOver(false);
    setError(null);
    setRound(round + 1);
  }

  const { request, plan } = hall;
  const views = tableViews({ ...request, tables: start.request.tables }, plan);
  const { standing, broken } = audit(request, plan.assignments);
  const stillHere = Object.fromEntries(Object.entries(start.plan.assignments).filter(([id]) => plan.assignments[id]));
  const moved = countMoves(stillHere, plan);
  const checks = signatureChecks(request, plan).filter((c) => c.total > 0);
  const fixed = steps.filter((s) => s.state === "fixed").length;

  return (
    <Stage
      title="The wedding night test"
      onClose={onClose}
      room={<FloorView tables={views} moves={moveGroups(request, plan)} planKey={`${round}-${fixed}`} changesOnly broken={gone.map((t) => t.id)} />}
    >
      <dl className="stage__score">
        <div>
          <dt>Rules broken</dt>
          <dd className={broken ? "is-bad" : "is-good"}>{broken}</dd>
        </div>
        <div>
          <dt>Without a seat</dt>
          <dd className={standing ? "is-bad" : "is-good"}>{standing}</dd>
        </div>
        <div>
          <dt>Changed table</dt>
          <dd>{moved}</dd>
        </div>
      </dl>
      {steps.length === 0 && !error && !over && <p className="stage__say">Everyone is seated. What could go wrong?</p>}
      <ol className="stage__steps" role="log">
        {steps.map((s, i) => (
          <li key={i} className={`stage__step stage__step--${s.state}`}>
            <span className="stage__mark">{s.state === "solving" ? <span className="spin" /> : <Icon name={s.state === "fixed" ? "ok" : "error"} />}</span>
            <div>
              <h3>{s.surprise.title}</h3>
              <p>{s.surprise.detail}</p>
              <p className="stage__result">{s.state === "solving" ? "Finding a way" : `${s.said} ${s.seconds!.toFixed(1)} seconds.`}</p>
            </div>
          </li>
        ))}
      </ol>
      {error && (
        <p className="stage__error" role="alert">
          {error}
        </p>
      )}
      {over && (
        <div className="stage__end" role="status">
          <p className="stage__say">
            {steps.length === 0
              ? "None of the surprises fit this wedding."
              : broken + standing === 0
                ? `${fixed} ${fixed === 1 ? "surprise" : "surprises"} solved, and every guest still has a proper seat.`
                : "The night is over, but something is still wrong."}
          </p>
          <ul className="stage__facts">
            {checks.map((c) => (
              <li key={c.need}>
                <Status tone={c.ok === c.total ? "ok" : "error"} icon={c.ok === c.total ? "ok" : "error"}>
                  {c.label}: {c.ok} of {c.total} met
                </Status>
              </li>
            ))}
          </ul>
          <p className="mut">This was a rehearsal. Your saved plan hasn't changed.</p>
        </div>
      )}
      {(over || error) && (
        <button type="button" className="btn btn--primary" onClick={again}>
          <Icon name="undo" /> Run it again
        </button>
      )}
      <div ref={bottom} />
    </Stage>
  );
}
