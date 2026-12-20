import { useState } from "react";
import { countMoves, seatsBefore, signatureChecks } from "../lib/plan";
import { type LoadedPlan, errorText, planFromScratch } from "../lib/plans";
import { people } from "./NoticeFlash";
import { Alert, Icon, Panel } from "./ui";

/** What the late change cost the guests, next to what planning everything again would have cost them. */
export function RepairComparison({ current, onClose }: { current: LoadedPlan; onClose: () => void }) {
  const { plan, request } = current;
  const [scratch, setScratch] = useState(current.scratch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const before = seatsBefore(plan);
  const total = Object.keys(before).length;
  const repaired = plan.moved.length;
  const again = scratch && countMoves(before, scratch.plan);
  const spared = again === undefined ? 0 : again - repaired;

  async function compare() {
    setBusy(true);
    setError(null);
    try {
      await planFromScratch(current);
      setScratch(current.scratch);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const checks = signatureChecks(request, plan);
  const scratchChecks = scratch && signatureChecks(request, scratch.plan);

  const row = (label: string, moved: number | undefined, kind: string) => (
    <div className={`versus__row versus__row--${kind}`}>
      <dt>{label}</dt>
      <dd>
        <span className="versus__track" aria-hidden="true">
          {moved !== undefined && <i style={{ width: `${(moved / Math.max(total, 1)) * 100}%` }} />}
        </span>
        <span className="versus__n">
          {moved === undefined ? <span className="mut">{busy ? "Planning\u2026" : "Not compared yet"}</span> : <><b>{moved}</b> of {total} change table</>}
        </span>
      </dd>
    </div>
  );

  return (
    <Panel
      title={again === undefined ? "Repair or start again?" : spared > 0 ? `Repairing the plan spared ${people(spared)} a move` : "Repair or start again?"}
      description={
        again === undefined
          ? "The late change was fitted into the plan people already know. See what planning the whole room again would have done to them."
          : "Both plans use the same guest list, rules and solver. The plan from scratch was only made to compare, and wasn't saved."
      }
      actions={
        <>
          {!scratch && (
            <button type="button" className="btn" disabled={busy} onClick={compare}>
              {busy ? "Comparing" : "Compare with starting again"}
            </button>
          )}
          <button type="button" className="iconbtn" aria-label="Close the comparison" title="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </>
      }
    >
      <dl className="versus" aria-busy={busy}>
        {row("Smart repair", repaired, "repair")}
        {row("From scratch", again, "scratch")}
      </dl>
      {scratchChecks && (
        <div className="scroll" role="status">
          <table className="list list--tight">
            <thead>
              <tr>
                <th scope="col">Rules met</th>
                <th scope="col">Smart repair</th>
                <th scope="col">From scratch</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c, i) => (
                <tr key={c.need}>
                  <th scope="row">{c.label}</th>
                  <td>
                    {c.ok} of {c.total}
                  </td>
                  <td>
                    {scratchChecks[i].ok} of {scratchChecks[i].total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && (
        <Alert tone="error" title="The comparison didn't finish">
          <p>{error}</p>
        </Alert>
      )}
    </Panel>
  );
}
