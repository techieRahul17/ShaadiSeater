import { useState } from "react";
import { CostDialog } from "../components/CostDialog";
import { Shell } from "../components/Shell";
import { Facts, PageHeader, Panel } from "../components/ui";
import { dollars } from "../lib/cost";
import { links } from "../lib/route";
import { type Run, allRuns } from "../lib/runs";

const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What the service costs to run. For the team only: nothing in the app links here. */
export function AdminPage() {
  const [runs] = useState(allRuns);
  const [open, setOpen] = useState<Run | null>(null);
  const total = runs.reduce((sum, r) => sum + r.cost.usd, 0);
  const average = runs.length ? total / runs.length : 0;

  return (
    <Shell crumbs={[{ label: "Events", href: links.events }, { label: "AWS costs" }]}>
      <PageHeader title="AWS costs">For the team that runs Shaadi Seating. Planners and guests don't see this page.</PageHeader>
      <Panel title="Overview">
        <Facts
          items={[
            ["Runs", runs.length.toLocaleString("en-IN")],
            ["Total cost", dollars(total)],
            ["Average run", dollars(average)],
            ["1,000 average runs", dollars(average * 1000)],
          ]}
        />
      </Panel>
      <Panel title="Runs" count={runs.length} description="Started from this browser, newest first. Select a cost to see it by service.">
        {runs.length === 0 ? (
          <p className="mut pad">No runs yet. Seat an event, then come back.</p>
        ) : (
          <div className="scroll">
            <table className="list list--stack">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Event</th>
                  <th scope="col">What</th>
                  <th scope="col">Guests</th>
                  <th scope="col">Took</th>
                  <th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={`${r.at}-${r.what}`}>
                    <th scope="row" data-label="When">{when(r.at)}</th>
                    <td data-label="Event">{r.event}</td>
                    <td data-label="What">
                      {r.what}, {r.outcome.toLowerCase()}
                    </td>
                    <td data-label="Guests">{r.guests.toLocaleString("en-IN")}</td>
                    <td data-label="Took">{r.seconds.toFixed(1)} s</td>
                    <td data-label="Cost">
                      <button type="button" className="link" onClick={() => setOpen(r)}>
                        {dollars(r.cost.usd)}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {open && <CostDialog cost={open.cost} local={open.local} onClose={() => setOpen(null)} />}
    </Shell>
  );
}
