import { useEffect, useMemo, useState } from "react";
import { apiBaseUrl, getLatestVersion, solveAndWait } from "./api/client";
import type { JobResult, Problem, SolveRequest } from "./api/types";
import { FloorView } from "./components/FloorView";
import { GuestFinder } from "./components/GuestFinder";
import { Legend } from "./components/Legend";
import { TableDetail } from "./components/TableDetail";
import { moveGroups, readableMessage, signatureChecks, tableViews, withLateGuests } from "./lib/plan";
import impossibleSeed from "../../data/seed/impossible.json";
import lateFamily from "../../data/seed/late_family.json";
import weddingSeed from "../../data/seed/wedding_400.json";

const wedding = weddingSeed as SolveRequest;
const impossible = impossibleSeed as SolveRequest;
const late = lateFamily as Pick<SolveRequest, "guests" | "parties">;

const people = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

const PROBLEM_TITLES: Record<string, string> = {
  OVER_CAPACITY: "Too many guests",
  NOT_ENOUGH_ACCESSIBLE: "Too few accessible seats",
  PARTY_TOO_LARGE: "Family too large for any table",
  PARTY_TOO_LARGE_FOR_ACCESSIBLE: "Family too large for an accessible table",
  KEEP_APART_IN_FAMILY: "Two rules contradict each other",
  COULD_NOT_PLACE: "Some guests don't fit",
};

interface Outcome {
  title: string;
  detail: string;
}

function outcomeOf(request: SolveRequest, result: JobResult | null, seconds: string): Outcome {
  if (!result) {
    const attending = request.guests.filter((g) => g.rsvp !== "no").length;
    const seats = request.tables.reduce((n, t) => n + t.capacity, 0);
    return {
      title: `${people(attending)}, no seats yet`,
      detail: `${request.tables.length} tables and ${seats} chairs, from the cold door to the fireplace. Seat everyone to begin.`,
    };
  }
  const { plan } = result;
  switch (result.status) {
    case "SOLVED": {
      const { seated = 0, churn = 0 } = plan?.stats ?? {};
      const added = plan?.newlySeated.length ?? 0;
      if (plan?.mode === "incremental") {
        return {
          title: `${added} more seated, only ${churn} moved`,
          detail: `The other ${people(seated - added - churn)} kept their tables. Planned again in ${seconds} seconds.`,
        };
      }
      return { title: "Everyone has a seat", detail: `${people(seated)} seated in ${seconds} seconds.` };
    }
    case "INFEASIBLE":
      return { title: "This guest list can't be seated", detail: "No plan was saved. Fix these first:" };
    case "INVALID":
      return { title: "This guest list has mistakes", detail: "No plan was saved. Fix these first:" };
    case "CONFLICT":
      return { title: "Someone saved a newer plan", detail: "Seat everyone again to start from the latest version." };
    default:
      return { title: "The solver stopped unexpectedly", detail: "Nothing was saved. Try again." };
  }
}

function warningText(w: Problem): string {
  if (w.code === "TENTATIVE_GUESTS" && w.guestIds) {
    const n = w.guestIds.length;
    return `${people(n)} ${n === 1 ? "hasn't" : "haven't"} replied yet. Their seats are held.`;
  }
  return w.message;
}

function errorText(e: unknown): string {
  // fetch() rejects with a TypeError when the server can't be reached at all.
  if (e instanceof TypeError) {
    return `The seating service at ${apiBaseUrl()} isn't answering. Check that it is running, then try again.`;
  }
  return e instanceof Error ? e.message : String(e);
}

export default function App() {
  const [request, setRequest] = useState<SolveRequest>(wedding);
  const [result, setResult] = useState<JobResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);

  const plan = result?.status === "SOLVED" ? (result.plan ?? null) : null;
  const views = useMemo(() => tableViews(request, plan), [request, plan]);
  const checks = useMemo(() => (plan || !result ? signatureChecks(request, plan ?? { assignments: {} }) : []), [request, plan, result]);
  const moves = useMemo(() => moveGroups(request, plan), [request, plan]);
  const selectedView = views.find((v) => v.id === selected);
  const tableName = (id: string) => views.find((v) => v.id === id)?.name ?? id;

  const seconds = (elapsed / 1000).toFixed(1);
  let outcome = outcomeOf(request, result, seconds);
  if (error) outcome = { title: "The plan couldn't be made", detail: error };
  if (busy) outcome = { title: busy, detail: `${seconds} seconds` };
  const settled = !busy && !error;
  const listsProblems = settled && (result?.status === "INFEASIBLE" || result?.status === "INVALID");
  const failed = !busy && (!!error || (!!result && !plan));

  useEffect(() => {
    if (!busy) return;
    const started = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - started), 100);
    return () => clearInterval(timer);
  }, [busy]);

  // Below 1080px the guest list sits under the floor plan, out of sight of the table just tapped.
  useEffect(() => {
    if (selected && window.matchMedia?.("(max-width: 1080px)").matches) {
      document.querySelector(".detail")?.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);

  async function run(label: string, makeRequest: () => SolveRequest | Promise<SolveRequest>) {
    setBusy(label);
    setError(null);
    setElapsed(0);
    setSelected(null);
    setFound(null);
    const started = performance.now();
    try {
      const req = await makeRequest();
      const res = await solveAndWait(req, { baseUrl: apiBaseUrl() });
      setRequest(req);
      setResult(res);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setElapsed(performance.now() - started);
      setBusy(null);
    }
  }

  // Build on the latest saved version, so a reloaded page doesn't hit CONFLICT on its first solve.
  const solve = () =>
    run("Seating everyone", async () => ({
      ...wedding,
      baseVersion: await getLatestVersion(wedding.eventId, { baseUrl: apiBaseUrl() }),
    }));
  const addLateFamily = () => plan && run("Making room for six more", () => withLateGuests(request, plan, late));
  const tryImpossible = () => run("Checking the guest list", () => impossible);

  function select(id: string) {
    setFound(null);
    setSelected((current) => (current === id ? null : id));
  }

  return (
    <div className="app">
      <header className="top">
        <h1>Shaadi Seating Solver</h1>
        <div className="actions">
          <button type="button" className="btn btn--primary" onClick={solve} disabled={!!busy}>
            Seat everyone
          </button>
          <button
            type="button"
            className="btn"
            onClick={addLateFamily}
            disabled={!!busy || !plan || request.mode === "incremental"}
          >
            Add a late family of six
          </button>
          <button type="button" className="btn" onClick={tryImpossible} disabled={!!busy}>
            Try an impossible list
          </button>
        </div>
      </header>

      <main className="layout">
        <section className={`outcome${failed ? " outcome--failed" : ""}`}>
          {/* The running clock would be read out ten times a second, so only the title is announced. */}
          <div role="status">
            <h2 className="outcome__title">{outcome.title}</h2>
          </div>
          <p>{outcome.detail}</p>
          {listsProblems && (
            <ul className="problems">
              {result?.problems?.map((p) => (
                <li key={p.code + p.message}>
                  <h3>{PROBLEM_TITLES[p.code] ?? "Needs fixing"}</h3>
                  <p>{readableMessage(p, request)}</p>
                </li>
              ))}
            </ul>
          )}
          {settled && checks.length > 0 && (
            <ul className="checks">
              {checks.map((c) => (
                <li key={c.label} className={!plan ? "is-open" : c.ok === c.total ? "is-met" : "is-short"}>
                  <span>{c.label}</span>
                  <strong>
                    {c.ok} of {c.total}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="room">
          <FloorView
            tables={views}
            moves={moves}
            selected={selected}
            highlightedGuest={found}
            busy={!!busy}
            planKey={plan?.version}
            changesOnly={plan?.mode === "incremental"}
            onSelect={select}
          />
          <Legend />
        </div>

        <aside className="side" aria-label="Guests and tables">
          {plan && (
            <GuestFinder
              tables={views}
              onFind={(tableId, guestId) => {
                setSelected(tableId);
                setFound(guestId);
              }}
            />
          )}
          {selectedView ? (
            <TableDetail
              table={selectedView}
              highlightedGuest={found}
              tableName={tableName}
              onClose={() => setSelected(null)}
            />
          ) : (
            plan && (
              <>
                {moves.length > 0 ? (
                  <section className="moves">
                    <h2>Who moved</h2>
                    <ul>
                      {moves.map((m) => (
                        <li key={`${m.from}-${m.to}`}>
                          <button type="button" onClick={() => select(m.to)}>
                            <strong>
                              {tableName(m.from)} to {tableName(m.to)}
                            </strong>
                            <span>{m.names.join(", ")}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : (
                  <p className="muted">Select a table to see who sits there and why.</p>
                )}
                {result?.warnings?.map((w) => (
                  <p key={w.code} className="muted">
                    {warningText(w)}
                  </p>
                ))}
              </>
            )
          )}
        </aside>
      </main>
    </div>
  );
}
