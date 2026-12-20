import { useEffect, useState } from "react";
import { type Way, findWays } from "../lib/fixes";
import { signatureChecks } from "../lib/plan";
import { type Attempt, errorText, testFix } from "../lib/plans";
import { people } from "./NoticeFlash";
import { Alert, Panel, Status } from "./ui";

interface Props {
  attempt: Attempt;
  /** The event's name, for the log of runs. */
  event: string;
  /** The impossible demo list, which is not this event's own. */
  trial: boolean;
  disabled: boolean;
  onUse: (way: Way) => void;
}

/** After a refusal: what would make the list possible. Every way shown has already been solved. */
export function WaysOut({ attempt, event, trial, disabled, onUse }: Props) {
  const [ways, setWays] = useState<Way[]>([]);
  const [state, setState] = useState<"looking" | "done" | { error: string }>("looking");

  useEffect(() => {
    let stopped = false;
    // A moment later, so a page that closes at once (or React's double check in development) starts nothing.
    const timer = setTimeout(() => {
      findWays(
        attempt.request,
        attempt.result.problems ?? [],
        (request) => testFix(event, request),
        (way) => setWays((found) => [...found, way]),
        () => stopped,
      ).then(
        () => !stopped && setState("done"),
        (e) => !stopped && setState({ error: errorText(e) }),
      );
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [attempt, event]);

  const looking = state === "looking";
  return (
    <Panel
      title="Ways to fix it"
      description={
        trial
          ? "Each one was solved first, so you know it works. Choosing one makes a new event and leaves this one as it is."
          : "Each one was solved first, so you know it works. Choose one to change the event and seat everyone."
      }
    >
      {ways.length > 0 && (
        <ul className="ways">
          {ways.map((way) => {
            const moved = way.plan.moved.length;
            return (
              <li key={way.key}>
                <ol>
                  {way.steps.map((s) => (
                    <li key={s.key}>
                      <b>{s.title}</b>
                      <span className="mut">{s.detail}</span>
                    </li>
                  ))}
                </ol>
                <div className="ways__result">
                  <Status tone="ok" icon="ok">
                    {people(way.plan.stats.seated)} seated
                  </Status>
                  {signatureChecks(way.request, way.plan)
                    .filter((c) => c.need === "warm" && c.total > 0)
                    .map((c) => (
                      <Status key={c.need} tone={c.ok === c.total ? "ok" : "quiet"} icon={c.ok === c.total ? "ok" : "info"}>
                        {c.ok} of {c.total} warm seats
                      </Status>
                    ))}
                  {way.plan.mode === "incremental" && (
                    <Status tone={moved ? "quiet" : "ok"} icon={moved ? "info" : "ok"}>
                      {moved ? `${people(moved)} ${moved === 1 ? "changes" : "change"} table` : "Nobody changes table"}
                    </Status>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={disabled}
                  aria-label={`Use this fix: ${way.steps.map((s) => s.title).join(", and ")}`}
                  onClick={() => onUse(way)}
                >
                  Use this fix
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {looking && (
        <p className="ways__looking" role="status">
          <span className="spin" aria-hidden="true" /> {ways.length ? "Looking for another way." : "Trying fixes with the solver."}
        </p>
      )}
      {state === "done" && ways.length === 0 && <p className="mut">No simple fix seats everyone. Change the guest list or the tables, then try again.</p>}
      {typeof state === "object" && (
        <Alert tone="info" title={ways.length ? "The search for more fixes stopped" : "Fixes couldn't be tested"}>
          <p>{state.error}</p>
        </Alert>
      )}
    </Panel>
  );
}
