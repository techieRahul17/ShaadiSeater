import { useMemo, useState } from "react";
import { apiBaseUrl, getLatestVersion, solveAndWait } from "./api/client";
import type { JobResult, SolveRequest } from "./api/types";
import { FloorView } from "./components/FloorView";
import { TableDetail } from "./components/TableDetail";
import { signatureChecks, tableViews, withLateGuests } from "./lib/plan";
import impossibleSeed from "../../data/seed/impossible.json";
import lateFamily from "../../data/seed/late_family.json";
import weddingSeed from "../../data/seed/wedding_400.json";

const wedding = weddingSeed as SolveRequest;
const impossible = impossibleSeed as SolveRequest;
const late = lateFamily as Pick<SolveRequest, "guests" | "parties">;

const LEGEND = [
  ["warm", "needs warmth"],
  ["wheel", "wheelchair"],
  ["apart", "keep-apart"],
  ["tentative", "RSVP pending"],
  ["moved", "moved"],
  ["new", "new"],
] as const;

export default function App() {
  const [request, setRequest] = useState<SolveRequest>(wedding);
  const [result, setResult] = useState<JobResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const plan = result?.status === "SOLVED" ? result.plan : null;
  const views = useMemo(() => tableViews(request, plan), [request, plan]);
  const checks = useMemo(() => (plan ? signatureChecks(request, plan) : []), [request, plan]);
  const selectedView = views.find((v) => v.id === selected);

  async function run(label: string, makeRequest: () => SolveRequest | Promise<SolveRequest>) {
    setBusy(label);
    setError(null);
    setElapsed(0);
    const started = performance.now();
    try {
      const req = await makeRequest();
      const res = await solveAndWait(req, { baseUrl: apiBaseUrl() }, () => setElapsed(performance.now() - started));
      setElapsed(performance.now() - started);
      setRequest(req);
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  // Build on the latest saved version, so a reloaded page doesn't hit CONFLICT on its first Solve.
  const solve = () =>
    run("Solving", async () => ({
      ...wedding,
      baseVersion: await getLatestVersion(wedding.eventId, { baseUrl: apiBaseUrl() }),
    }));
  const addLateFamily = () => plan && run("Re-solving", () => withLateGuests(request, plan, late));
  const tryImpossible = () => run("Checking", () => impossible);

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Shaadi Seating Solver</h1>
          <p className="muted">
            {request.guests.filter((g) => g.rsvp !== "no").length} guests · {request.tables.length} tables · winter
            wedding
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn--primary" onClick={solve} disabled={!!busy}>
            Solve
          </button>
          <button type="button" className="btn" onClick={addLateFamily} disabled={!!busy || !plan || request.mode === "incremental"}>
            Add late family of 6
          </button>
          <button type="button" className="btn btn--ghost" onClick={tryImpossible} disabled={!!busy}>
            Try an impossible request
          </button>
        </div>
      </header>

      <div className="status" role="status">
        {busy && (
          <span>
            {busy}… {(elapsed / 1000).toFixed(1)}s
          </span>
        )}
        {!busy && result && (
          <span>
            <strong>{result.status}</strong>
            {plan && (
              <>
                {" "}
                · v{plan.version} · {plan.stats.seated}/{plan.stats.seats} seated in {(elapsed / 1000).toFixed(1)}s
                {plan.mode === "incremental" && (
                  <>
                    {" "}
                    · <strong>{plan.stats.churn}</strong> guests moved, {plan.newlySeated.length} newly seated
                  </>
                )}
              </>
            )}
          </span>
        )}
        {error && <span className="error">{error}</span>}
      </div>

      {checks.length > 0 && (
        <ul className="checks">
          {checks.map((c) => (
            <li key={c.label} className={c.ok === c.total ? "ok" : "warn"}>
              {c.ok === c.total ? "✓" : "!"} {c.label}: {c.ok}/{c.total}
            </li>
          ))}
        </ul>
      )}

      {result && (result.problems?.length ?? 0) > 0 && (
        <ul className="problems">
          {result.problems!.map((p) => (
            <li key={p.code + p.message}>
              <strong>{p.code}</strong> {p.message}
            </li>
          ))}
        </ul>
      )}

      <main className="layout">
        <div className="floor-wrap">
          <FloorView tables={views} selected={selected} onSelect={setSelected} />
        </div>
        <aside className="side">
          <ul className="legend" aria-label="Legend">
            {LEGEND.map(([modifier, label]) => (
              <li key={modifier}>
                <span className={`chip chip--${modifier}`} /> {label}
              </li>
            ))}
          </ul>
          {selectedView ? <TableDetail table={selectedView} /> : <p className="muted">Click a table to see who sits there and why.</p>}
          {(result?.warnings?.length ?? 0) > 0 && (
            <ul className="warnings">
              {result!.warnings!.map((w) => (
                <li key={w.code}>{w.message}</li>
              ))}
            </ul>
          )}
        </aside>
      </main>
      <footer className="muted">API: {apiBaseUrl()}</footer>
    </div>
  );
}
