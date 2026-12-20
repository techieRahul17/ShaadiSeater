import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Progress, SolveRequest } from "../api/types";
import { AddGuestsDialog } from "../components/AddGuestsDialog";
import { Assistant, type AssistantHandle } from "../components/Assistant";
import { DownloadDialog } from "../components/DownloadDialog";
import { FloorView, type Moving } from "../components/FloorView";
import { GuestFinder } from "../components/GuestFinder";
import { RepairComparison } from "../components/RepairComparison";
import { MealSummary, MealsDialog } from "../components/Meals";
import { QrDialog } from "../components/QrDialog";
import { ShareDialog, type ShareMode } from "../components/ShareDialog";
import { type Build, type Notice, NoticeFlash, PROBLEM_TITLES, people } from "../components/NoticeFlash";
import { FLOOR_LOOKS, type Look, StyleDialog, savedLook } from "../components/StyleDialog";
import { TableDetail } from "../components/TableDetail";
import { TableList } from "../components/TableList";
import { WaysOut } from "../components/WaysOut";
import { WorkflowProgress } from "../components/WorkflowProgress";
import { Shell } from "../components/Shell";
import { Facts, Flash, Icon, PageHeader, Panel, Status } from "../components/ui";
import { DEFAULT_RULES, type StoredEvent, getEvent, impossibleWedding, lateFamily, newEventId, requestOf, resetDemo, saveEvent, useEvents, withRules } from "../lib/events";
import { type Way, changeList, hallWith } from "../lib/fixes";
import {
  HEAT_STOPS,
  type Need,
  moveGroups,
  movesWith,
  offLimits,
  repairing,
  shortName,
  signatureChecks,
  tableViews,
  warmthColor,
  withGuests,
} from "../lib/plan";
import { type Attempt, errorText, forgetPlan, loadedPlan, refreshPlan, restorePlan, seat } from "../lib/plans";
import { mealsOf } from "../lib/meals";
import { whoAre } from "../lib/assistant";
import { useGuestDrag } from "../lib/useGuestDrag";
import { newReplies } from "../lib/replies";
import { go, links } from "../lib/route";

/** Events the wizard has just created, to be seated as soon as their page opens. */
export const seatOnArrival = new Set<string>();

const FOCUS_LABELS: Record<Need, string> = {
  warm: "Needs a warm seat",
  wheelchair: "Uses a wheelchair",
  apart: "Kept apart",
  pending: "No reply yet",
};

const scale = `linear-gradient(to right, ${HEAT_STOPS.map(([w]) => `${warmthColor(w)} ${w * 10}%`).join(", ")})`;

export function PlanPage({ id }: { id: string }) {
  const event = useEvents().find((e) => e.id === id);
  const [loading, setLoading] = useState(() => !loadedPlan(id) && (!event || !!event.saved));
  const [busy, setBusy] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [focus, setFocus] = useState<Need | null>(null);
  const [look, setLook] = useState<Look>(savedLook);
  const [dialog, setDialog] = useState<"add" | "download" | "style" | "qr" | "meals" | null>(null);
  /** The version whose comparison was closed. The next late change brings a new one. */
  const [closed, setClosed] = useState<number | null>(null);
  const [sharing, setSharing] = useState<ShareMode | null>(null);
  /** A guest on the way to another table: following the mouse, or waiting for a table to be chosen. */
  const [moving, setMoving] = useState<(Moving & { guestId: string; dragged: boolean }) | null>(null);
  const assistant = useRef<AssistantHandle>(null);

  const current = loadedPlan(id);
  const plan = current?.plan ?? null;
  const request = useMemo(
    () => current?.request ?? (event ? withRules(requestOf(event), id, event.rules) : null),
    [current, event, id],
  );
  const views = useMemo(() => (request ? tableViews(request, plan) : []), [request, plan]);
  const checks = useMemo(() => (request ? signatureChecks(request, plan ?? { assignments: {} }) : []), [request, plan]);
  const moves = useMemo(() => (request ? moveGroups(request, plan) : []), [request, plan]);
  const tableName = (tid: string) => views.find((v) => v.id === tid)?.name ?? tid;
  const selectedView = views.find((v) => v.id === selected);

  useEffect(() => {
    if (!busy) return;
    const started = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - started), 100);
    return () => clearInterval(timer);
  }, [busy]);

  async function restore() {
    setLoading(true);
    setNotice(null);
    try {
      await restorePlan(id);
    } catch (e) {
      setNotice({ kind: "error", text: errorText(e) });
    } finally {
      setLoading(false);
    }
  }

  // Once per event: App gives this page a new key when the event changes.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    if (event && seatOnArrival.delete(id)) void seatEveryone(event);
    else if (loading) void restore();
  });

  // Guests answer on their own phones, so look for a newer version while this page is open.
  const hasPlan = !!plan;
  useEffect(() => {
    if (!hasPlan || busy || loading) return;
    let stopped = false;
    const look = async () => {
      if (document.hidden) return;
      const news = await refreshPlan(id).catch(() => null); // Offline for a moment: try again next time.
      if (!news || stopped) return;
      const replies = newReplies(news.before, news.after);
      setProgress(null);
      setNotice(replies ? { kind: "replies", news: replies } : { kind: "newer", version: news.after.plan.version });
    };
    const timer = setInterval(look, 8000);
    document.addEventListener("visibilitychange", look);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [id, hasPlan, busy, loading]);

  // On narrow screens the guest list sits under the floor plan, out of sight of the table just tapped.
  useEffect(() => {
    if (selected && window.matchMedia?.("(max-width: 1100px)").matches) {
      document.querySelector(".detail")?.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);

  function startMove(guestId: string, dragged: boolean) {
    if (!request || !plan) return;
    const guestIds = movesWith(request, guestId);
    setMoving({ guestId, guestIds, dragged, from: plan.assignments[guestId], over: null, offLimits: offLimits(request, guestIds) });
    if (!dragged) document.querySelector(".floor, .tables")?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }

  function finishMove(tableId: string | null) {
    setMoving(null);
    if (!moving || !request || !tableId || tableId === moving.from || moving.offLimits.has(tableId)) return;
    assistant.current?.act([{ type: "seat", guestIds: [moving.guestId], tableId }], `Seat ${whoAre(moving.guestIds, request)} at ${tableName(tableId)}`);
  }

  const { grab, label: dragLabel } = useGuestDrag({
    onStart: (guestId) => startMove(guestId, true),
    onOver: (over) => setMoving((m) => m && { ...m, over }),
    onEnd: finishMove,
  });

  const choosing = !!moving && !moving.dragged;
  useEffect(() => {
    if (!choosing) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMoving(null);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [choosing]);

  function clearSelection() {
    setMoving(null);
    setSelected(null);
    setFound(null);
    setFocus(null);
  }

  /** A change the assistant was asked for. It tells the planner how it went, so there is no notice here. */
  async function runQuietly(label: string, changed: SolveRequest, build: (clean: SolveRequest) => SolveRequest): Promise<Attempt> {
    setBusy(label);
    setElapsed(0);
    setNotice(null);
    setProgress(null);
    clearSelection();
    try {
      return await seat(event!, changed, build, setProgress);
    } finally {
      setBusy(null);
    }
  }

  async function run(
    target: StoredEvent,
    label: string,
    list: SolveRequest,
    build: Build,
    trial = false,
  ): Promise<boolean> {
    setBusy(label);
    setElapsed(0);
    setNotice(null);
    setProgress(null);
    clearSelection();
    const started = performance.now();
    try {
      const attempt = await seat(target, list, build, setProgress);
      const { status, plan: next, problems } = attempt.result;
      if (status === "SOLVED" && next) {
        setNotice({
          kind: "solved",
          incremental: next.mode === "incremental",
          seated: next.stats.seated,
          added: next.newlySeated.length,
          moved: next.stats.churn,
          seconds: (performance.now() - started) / 1000,
          version: next.version,
        });
        return true;
      }
      if (status === "CONFLICT") setNotice({ kind: "conflict" });
      else if (status === "INFEASIBLE" || status === "INVALID") {
        setNotice({ kind: "refused", attempt, trial, list, build });
        if (!trial && !target.saved) {
          const title = PROBLEM_TITLES[problems?.[0]?.code ?? ""];
          saveEvent({ ...target, blocked: title ?? "The guest list needs fixing" });
        }
      } else setNotice({ kind: "error", text: "The solver stopped unexpectedly. Nothing was saved. Try again." });
    } catch (e) {
      setNotice({ kind: "error", text: errorText(e) });
    } finally {
      setBusy(null);
    }
    return false;
  }

  function seatEveryone(target: StoredEvent) {
    const list = requestOf(target);
    const n = withRules(list, id, target.rules).guests.filter((g) => g.rsvp !== "no").length;
    return run(target, `Seating ${people(n)}.`, list, "latest");
  }

  if (!event || !request) {
    return (
      <Shell crumbs={[{ label: "Events", href: links.events }, { label: "Seating plan" }]}>
        {loading ? (
          <Flash tone="info" busy title="Opening the seating plan." />
        ) : (
          <>
            <PageHeader title={notice ? "The event couldn't be opened" : "Event not found"}>
              {notice?.kind === "error" ? notice.text : "No seating plan is saved under this link."}
            </PageHeader>
            <div className="acts">
              <a className="btn btn--primary" href={links.events}>
                See all events
              </a>
              {notice && (
                <button type="button" className="btn" onClick={restore}>
                  Try again
                </button>
              )}
            </div>
          </>
        )}
      </Shell>
    );
  }

  const list = requestOf(event);
  const attending = request.guests.filter((g) => g.rsvp !== "no");
  const pending = attending.filter((g) => g.rsvp !== "yes").length;
  const seats = request.tables.reduce((n, t) => n + t.capacity, 0);
  const seated = plan?.stats.seated ?? 0;
  const working = !!busy || loading;
  const lateAdded = list.guests.some((g) => g.id === lateFamily.guests[0].id);

  function addGuests(target: StoredEvent, added: Pick<SolveRequest, "guests" | "parties">, label: string) {
    setDialog(null);
    return run(target, label, withGuests(list, added), plan ? (clean) => repairing(clean, plan) : "latest");
  }

  const tryImpossible = () =>
    run(event, "Checking the impossible guest list.", impossibleWedding, (clean) => ({ ...clean, eventId: impossibleWedding.eventId }), true);

  async function useWay(way: Way, refused: Extract<Notice, { kind: "refused" }>) {
    const fixed = changeList(way, refused.list);
    const rules = way.steps.reduce((all, s) => ({ ...all, ...s.rules }), event!.rules ?? DEFAULT_RULES);
    if (refused.trial) {
      const { type, date, time, venue, city } = event!;
      const made = newEventId("Impossible wedding");
      saveEvent({ id: made, name: "Impossible wedding, fixed", type, date, time, venue, city, rules, request: fixed });
      seatOnArrival.add(made);
      go(links.plan(made));
      return;
    }
    const hall = event!.hall && hallWith(event!.hall, fixed.tables);
    // The event only changes once everyone has a seat.
    if (await run({ ...event!, rules }, "Putting the fix in place.", fixed, refused.build)) saveEvent({ ...getEvent(id)!, rules, hall });
  }

  function startOver() {
    forgetPlan(id);
    go(links.plan(resetDemo(id).id));
  }

  function unpin(guestId: string) {
    const pinned = movesWith(request!, guestId).filter((g) => request!.guests.find((x) => x.id === g)?.locked);
    assistant.current?.act([{ type: "unpin", guestIds: pinned }], `Let ${whoAre(pinned, request!)} be moved again`);
  }

  function select(tid: string) {
    if (moving) {
      if (!moving.offLimits.has(tid)) finishMove(tid);
      return;
    }
    setFound(null);
    setSelected((now) => (now === tid ? null : tid));
  }

  const mover = moving && whoAre(moving.guestIds, request);
  const overTable = moving?.over && moving.over !== moving.from ? views.find((v) => v.id === moving.over) : undefined;
  const free = overTable ? overTable.capacity - overTable.guests.length : 0;

  const focusButton = (need: Need) =>
    plan &&
    (look === "dots" || look === "initials") && (
      <button type="button" className="link" aria-pressed={focus === need} onClick={() => setFocus(focus === need ? null : need)}>
        {focus === need ? "Show everyone" : "Show on plan"}
      </button>
    );

  const check = ({ need, ok, total }: (typeof checks)[number]): ReactNode => {
    if (total === 0) return <span className="mut">None needed</span>;
    if (!plan) return <span className="mut">{total} to seat</span>;
    return (
      <>
        <Status tone={ok === total ? "ok" : "error"} icon={ok === total ? "ok" : "error"}>
          {ok} of {total} met
        </Status>
        {focusButton(need)}
      </>
    );
  };

  return (
    <Shell crumbs={[{ label: "Events", href: links.events }, { label: event.name }]}>
      {loading && <Flash tone="info" busy title="Opening the saved plan." />}
      {busy && (
        <Flash tone="info" busy title={busy}>
          {(elapsed / 1000).toFixed(1)} seconds
        </Flash>
      )}
      {!busy && notice && (
        <NoticeFlash
          notice={notice}
          hasPlan={!!plan}
          editHref={event.hall && links.edit(id)}
          onReload={() => {
            forgetPlan(id);
            void restore();
          }}
          onDismiss={() => setNotice(null)}
        />
      )}
      {!busy && notice?.kind === "refused" && notice.attempt.result.status === "INFEASIBLE" && (
        <WaysOut attempt={notice.attempt} event={event.name} trial={notice.trial} disabled={working} onUse={(way) => useWay(way, notice)} />
      )}
      {progress && (busy || notice) && <WorkflowProgress progress={progress} running={!!busy} />}

      <PageHeader
        title={event.name}
        actions={
          <>
            {event.hall && (
              <a className="btn" href={links.edit(id)}>
                <Icon name="edit" /> Edit event
              </a>
            )}
            <button type="button" className="btn" disabled={working} onClick={() => setDialog("add")}>
              <Icon name="add" /> Add guests
            </button>
            <button type="button" className="btn" disabled={working || !plan} onClick={() => setDialog("qr")}>
              <Icon name="qr" /> Guest QR code
            </button>
            <button type="button" className="btn" disabled={working || !plan} onClick={() => setSharing(pending ? "ask" : "seats")}>
              <Icon name="whatsapp" /> WhatsApp
            </button>
            <button type="button" className="btn" disabled={working || !plan} onClick={() => setDialog("download")}>
              <Icon name="download" /> Download
            </button>
            <button type="button" className="btn btn--primary" disabled={working} onClick={() => seatEveryone(event)}>
              Seat everyone
            </button>
          </>
        }
      >
        {request.tables.length} tables, {seats} seats, {people(list.guests.length)} invited. Rules are never broken, and everything else is made
        as good as possible.
      </PageHeader>

      <div className="split">
        <div className="stack">
          <Panel title="Plan summary">
            <Facts
              items={[
                ["Guests seated", `${seated} of ${attending.length} attending`],
                ["Seats free", `${seats - seated} of ${seats}`],
                [
                  "Solve time",
                  plan ? (
                    plan.stats.iterations !== 0 ? (
                      `${current?.seconds ? `${current.seconds.toFixed(1)} s, ` : ""}${plan.stats.tries ?? 1} ${plan.stats.tries === 1 ? "search" : "searches in parallel"}`
                    ) : (
                      "No search needed"
                    )
                  ) : (
                    <span className="mut">Not seated yet</span>
                  ),
                ],
                [
                  "Saved version",
                  plan ? (
                    <>
                      <span>{`${plan.version}, ${plan.mode === "incremental" ? "with late changes" : "full plan"}`}</span>
                      {closed === plan.version && (
                        <button type="button" className="link" onClick={() => setClosed(null)}>
                          Show comparison
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="mut">None yet</span>
                  ),
                ],
                ...checks.map((c): [string, ReactNode] => [c.label, check(c)]),
                [
                  "No reply yet",
                  pending ? (
                    <>
                      <Status tone="quiet" icon="clock">
                        {pending} {pending === 1 ? "seat" : "seats"} held
                      </Status>
                      {focusButton("pending")}
                      {plan && (
                        <button type="button" className="link" onClick={() => setSharing("ask")}>
                          Ask on WhatsApp
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="mut">Nobody</span>
                  ),
                ],
              ]}
            />
            <MealSummary counts={mealsOf(request)} onOpen={plan ? () => setDialog("meals") : undefined} />
          </Panel>

          {current && plan?.mode === "incremental" && plan.newlySeated.length + plan.moved.length > 0 && !busy && closed !== plan.version && (
            <RepairComparison key={plan.version} current={current} onClose={() => setClosed(plan.version)} />
          )}

          <Panel
            title="Floor plan"
            count={request.tables.length}
            description={
              plan ? (
                "Select a table, or drag a guest to another one."
              ) : (
                <>
                  Every chair is empty. Choose <b>Seat everyone</b> to fill the hall.
                </>
              )
            }
            actions={
              <>
                {event.sample && (
                  <>
                    <button
                      type="button"
                      className="btn"
                      disabled={working || !plan || lateAdded}
                      onClick={() => addGuests(event, lateFamily, "Making room for a late family of six.")}
                    >
                      Add a late family
                    </button>
                    <button type="button" className="btn" disabled={working} onClick={tryImpossible}>
                      Try an impossible list
                    </button>
                    {(plan || event.request) && (
                      <button type="button" className="btn btn--quiet" disabled={working} onClick={startOver}>
                        Start over
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="iconbtn iconbtn--ring"
                  aria-label={`Table style: ${FLOOR_LOOKS[look].label}`}
                  title="Table style"
                  onClick={() => setDialog("style")}
                >
                  <Icon name="style" />
                </button>
              </>
            }
          >
            {choosing && (
              <div className="choosing" role="status">
                <p>
                  <b>Choose a table for {mover}.</b> Faded tables aren't possible.
                </p>
                <button type="button" className="btn" onClick={() => setMoving(null)}>
                  Cancel
                </button>
              </div>
            )}
            {look === "list" ? (
              <TableList tables={views} selected={selected} onSelect={select} closed={moving?.offLimits} />
            ) : (
              <>
                <FloorView
                  tables={views}
                  moves={moves}
                  selected={selected}
                  highlightedGuest={found}
                  focus={focus}
                  look={look}
                  busy={working}
                  planKey={plan?.version}
                  changesOnly={plan?.mode === "incremental"}
                  onSelect={select}
                  onGrab={plan && !working ? grab : undefined}
                  moving={moving}
                />
                <ul className="legend" aria-label="Key">
                  {focus ? (
                    <li>
                      <i className="dot dot--match" /> {FOCUS_LABELS[focus]}
                    </li>
                  ) : (
                    <li>
                      <i className="dot" /> Seat taken
                    </li>
                  )}
                  {!focus && plan?.mode === "incremental" && (
                    <>
                      <li>
                        <i className="dot dot--new" /> Just added
                      </li>
                      <li>
                        <i className="dot dot--moved" /> Moved
                      </li>
                    </>
                  )}
                  <li>
                    <i className="dot dot--free" /> Seat free
                  </li>
                  <li>
                    <i className="dot dot--step-free" /> Step-free table
                  </li>
                  <li className="legend__heat">
                    Cold <i style={{ background: scale }} /> Warm
                  </li>
                </ul>
              </>
            )}
          </Panel>

        </div>
        <div className="rail">
          <aside className="panel side" aria-label="Guests and tables">
            <div className="panel__body">
              {plan && (
                <GuestFinder
                  tables={views}
                  onFind={(tid, gid) => {
                    setSelected(tid);
                    setFound(gid);
                  }}
                />
              )}
              {selectedView ? (
                <TableDetail
                  table={selectedView}
                  highlightedGuest={found}
                  tableName={(tid) => shortName(tableName(tid))}
                  printHref={links.print(id, { sheets: "cards", table: selectedView.id })}
                  onClose={() => setSelected(null)}
                  onGrab={plan && !working ? grab : undefined}
                  onMove={plan && !working ? (g) => startMove(g, false) : undefined}
                  onUnpin={plan && !working ? unpin : undefined}
                />
              ) : moves.length > 0 ? (
                <section className="moves">
                  <h2>
                    Who moved <span className="count">({plan?.moved.length})</span>
                  </h2>
                  <p className="mut">Everyone else kept their table.</p>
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
                <div className="empty">
                  <h2>{plan ? "No table selected" : "No plan yet"}</h2>
                  <p className="mut">
                    {plan
                      ? "Select a table to see who sits there and why, or search for a guest."
                      : "Seat everyone first. Then the assistant in the corner can make changes for you, and you can open any table or print the cards."}
                  </p>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {plan && (
        <Assistant
          ref={assistant}
          eventId={id}
          working={working}
          onChange={runQuietly}
          onShow={(tid, gid) => {
            setSelected(tid);
            setFound(gid ?? null);
          }}
        />
      )}

      {moving?.dragged && (
        <div ref={dragLabel} className={`draglabel${overTable && moving.offLimits.has(overTable.id) ? " draglabel--no" : ""}`} aria-hidden="true">
          <b>{mover}</b>
          {overTable ? (
            <span>
              {overTable.name}: {moving.offLimits.get(overTable.id) ?? (free >= moving.guestIds.length ? `${free} seats free` : "others will make room")}
            </span>
          ) : (
            <span>Drop on a table</span>
          )}
        </div>
      )}

      {dialog === "add" && (
        <AddGuestsDialog
          existing={list}
          hasPlan={!!plan}
          onAdd={(added) => addGuests(event, added, `Adding ${people(added.guests.length)}.`)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "download" && plan && <DownloadDialog event={event} views={views} version={plan.version} onClose={() => setDialog(null)} />}
      {dialog === "meals" && plan && (
        <MealsDialog name={event.name} views={views} printHref={links.print(id, { sheets: "meals" })} onClose={() => setDialog(null)} />
      )}
      {dialog === "style" && <StyleDialog look={look} onChoose={setLook} onClose={() => setDialog(null)} />}
      {sharing && plan && <ShareDialog event={event} list={list} views={views} mode={sharing} onClose={() => setSharing(null)} />}
      {dialog === "qr" && plan && <QrDialog event={event} onClose={() => setDialog(null)} />}
    </Shell>
  );
}
