import type { Progress, RunCost, StepId, StepState } from "../api/types";
import { dollars } from "../lib/cost";

const STEPS: Record<StepId, { title: string; state: string }> = {
  validate: { title: "Check the list", state: "ValidateInput" },
  feasibility: { title: "Check it can fit", state: "CheckFeasibility" },
  seed: { title: "First plan", state: "GreedySeed" },
  refine: { title: "Search in parallel", state: "ParallelRefine" },
  verify: { title: "Check and save", state: "VerifyAndSave" },
};

const SAID: Record<StepState, string> = {
  waiting: "Waiting",
  running: "Running",
  done: "Done",
  stopped: "Found a problem",
  skipped: "Not needed",
  failed: "Failed",
};

const MARK: Partial<Record<StepState, string>> = { done: "\u2713", stopped: "!", failed: "\u2715" };

const time = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

interface Props {
  progress: Progress;
  running: boolean;
  cost?: RunCost | null;
  onCost?: () => void;
}

/** The solve workflow, step by step, as Step Functions (or the local server) reports it. */
export function WorkflowProgress({ progress, running, cost, onCost }: Props) {
  const { steps, searches, source } = progress;
  const total = steps.reduce((n, s) => n + (s.ms ?? 0), 0);
  const aws = source === "step-functions";
  const ended = steps.find((s) => s.state === "stopped" || s.state === "failed");

  return (
    <section className={`wf${running ? " wf--live" : ""}`} aria-label="Solve workflow">
      <header className="wf__head">
        <h2>
          {aws ? "AWS Step Functions" : "Local workflow"}
          <span className="mut">{aws ? " \u00b7 each step is a Lambda function" : " \u00b7 the same steps as AWS Step Functions"}</span>
        </h2>
        <p className="wf__total">
          {running ? (
            <span className="wf__live">Live</span>
          ) : ended ? (
            `Stopped at ${STEPS[ended.id].title.toLowerCase()}`
          ) : (
            total > 0 && `${time(total)} of work`
          )}
        </p>
      </header>
      <ol className="wf__steps">
        {steps.map((s) => {
          const lanes = s.id === "refine" && searches.total > 0;
          return (
            <li key={s.id} className={`wf__step is-${s.state}`}>
              <span className="wf__mark" aria-hidden="true">
                {MARK[s.state] ?? ""}
              </span>
              <div className="wf__text">
                {/* Only Step Functions runs the searches side by side. The local server runs them in turn. */}
                <strong>{s.id === "refine" && !aws ? "Search" : STEPS[s.id].title}</strong>
                <code>{STEPS[s.id].state}</code>
                <span className="wf__said">
                  <span className="sr-only">{SAID[s.state]}. </span>
                  {s.ms !== undefined && s.state !== "skipped" ? (
                    time(s.ms)
                  ) : (
                    <span aria-hidden="true">{SAID[s.state]}</span>
                  )}
                  {lanes && ` \u00b7 ${searches.done} of ${searches.total} searches`}
                </span>
                {lanes && (
                  <span className="wf__lanes" aria-hidden="true">
                    {Array.from({ length: searches.total }, (_, i) => (
                      <i key={i} className={i < searches.done ? "is-done" : s.state === "running" ? "is-running" : ""} />
                    ))}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!running && cost && (
        <p className="wf__cost">
          <span>
            {aws ? "This run cost" : "On AWS this run would cost"} about <b>{dollars(cost.usd)}</b>
          </span>
          {onCost && (
            <button type="button" className="link" onClick={onCost}>
              See the cost by service
            </button>
          )}
        </p>
      )}
    </section>
  );
}
