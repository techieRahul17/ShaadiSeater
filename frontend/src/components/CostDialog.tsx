import type { RunCost } from "../api/types";
import { costLines, dollars } from "../lib/cost";
import { Modal } from "./ui";

/** What one seating run costs on AWS, service by service. */
export function CostDialog({ cost, local, onClose }: { cost: RunCost; local: boolean; onClose: () => void }) {
  return (
    <Modal title="What this run costs on AWS" onClose={onClose}>
      <p className="cost__total">
        <strong>{dollars(cost.usd)}</strong>
        <span>
          About <b>{dollars(cost.usd * 1000)}</b> for 1,000 runs like it.
        </span>
      </p>
      <div className="scroll">
        <table className="list list--tight cost__list">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">What it used</th>
              <th scope="col">Cost</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {costLines(cost).map((l) => (
              <tr key={l.name}>
                <th scope="row">{l.name}</th>
                <td>{l.used}</td>
                <td>{dollars(l.usd)}</td>
                <td>
                  <span className="cost__share">
                    <i aria-hidden="true">
                      <i style={{ width: `${l.share * 100}%` }} />
                    </i>
                    {Math.round(l.share * 100)}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Nothing runs between seatings, so there are no servers to pay for while nobody is planning.</p>
      <p className="mut">
        {local
          ? "This run happened on this computer. The estimate is what it would cost on AWS with the same timings."
          : "Estimated from this run's own Step Functions history."}{" "}
        It uses on-demand prices for AWS Mumbai from December 2026 and ignores the free tier. It leaves out logs, tracing, storage and site hosting.
      </p>
    </Modal>
  );
}
