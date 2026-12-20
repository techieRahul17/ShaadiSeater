import { type FormEvent, type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { askAssistant } from "../api/client";
import type { AssistantAction, Plan, SolveRequest } from "../api/types";
import { applyActions, examples, questionFor, whatHappened, whyNot } from "../lib/assistant";
import { getEvent, requestOf } from "../lib/events";
import { backTo, repairing } from "../lib/plan";
import { type Attempt, errorText, loadedPlan, options, refreshPlan } from "../lib/plans";
import { canListen, hush, listen, speak } from "../lib/speech";
import { Icon } from "./ui";

interface Props {
  eventId: string;
  /** Something else is changing the plan right now. */
  working: boolean;
  /** Solve a changed guest list. Rejects when the service can't be reached. */
  onChange: (label: string, list: SolveRequest, build: (clean: SolveRequest) => SolveRequest) => Promise<Attempt>;
  onShow: (tableId: string, guestId?: string) => void;
  ref?: Ref<AssistantHandle>;
}

export interface AssistantHandle {
  /** Make a change that was shown rather than told, such as a guest dragged to another table. */
  act: (actions: AssistantAction[], said: string) => void;
}

interface Turn {
  role: "user" | "assistant";
  text: string;
}

interface Undo {
  list: SolveRequest;
  plan: Plan;
  /** Only while this is still the newest version. */
  version: number;
  /** What was asked for. */
  said: string;
}

const ALOUD_KEY = "shaadi-seating.aloud";
const UNDO = /^\W*(undo|go back|take (that|it) back)( (that|it|this|the last (one|change)))?\W*$/i;

function savedAloud(): boolean {
  try {
    return localStorage.getItem(ALOUD_KEY) !== "no";
  } catch {
    return true;
  }
}

/** Say or type what the plan should do. Every change goes through the same checked solve as the buttons. */
export function Assistant({ eventId, working, onChange, onShow, ref }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [thinking, setThinking] = useState(false);
  /** The examples are open again after a conversation has started. */
  const [ideas, setIdeas] = useState(false);
  const [aloud, setAloud] = useState(savedAloud);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [listening, setListening] = useState<ReturnType<typeof listen> | null>(null);
  const mic = useRef<ReturnType<typeof listen> | null>(null);
  const id = useId();

  const current = loadedPlan(eventId);
  const busy = thinking || working;
  const canUndo = !!undo && undo.version === current?.plan.version;

  // Leaving the page: stop listening and stop talking.
  useEffect(
    () => () => {
      mic.current?.cancel();
      hush();
    },
    [],
  );

  useImperativeHandle(ref, () => ({
    act: (actions, said) => void turn(said, () => makeChange(actions, said)),
  }));

  if (!current) return null;

  function answer(reply: string, spoken: boolean) {
    setTurns((t) => [...t, { role: "assistant", text: reply }]);
    if (spoken && savedAloud()) speak(reply);
  }

  async function send(message: string, spoken = false) {
    message = message.trim();
    if (!message) return;
    const history = turns.slice(-6);
    await turn(message, () => (UNDO.test(message) ? takeBack() : carryOut(message, history)), spoken);
  }

  async function turn(message: string, work: () => Promise<string>, spoken = false) {
    if (busy) return;
    hush();
    setText("");
    setIdeas(false);
    setOpen(true);
    setTurns((t) => [...t, { role: "user", text: message }]);
    setThinking(true);
    try {
      answer(await work(), spoken);
    } catch (e) {
      answer(errorText(e), spoken);
    } finally {
      setThinking(false);
    }
  }

  async function carryOut(message: string, history: Turn[]): Promise<string> {
    const asked = await askAssistant(questionFor(message, history, loadedPlan(eventId)!), options());
    if (!asked.actions.length) {
      if (asked.show) onShow(asked.show.tableId, asked.show.guestId);
      return asked.reply;
    }
    return makeChange(asked.actions, message);
  }

  async function makeChange(actions: AssistantAction[], said: string): Promise<string> {
    const event = getEvent(eventId)!;
    if (event.rules && !event.rules.warmSeats && actions.every((a) => a.type === "need" && a.need === "warm")) {
      return "Warm seats are turned off for this event. Turn them on under Edit event, then ask again.";
    }
    for (let attempt = 1; ; attempt++) {
      // A guest may have replied in the meantime, so start from what is here now.
      const before = loadedPlan(eventId)!;
      const own = requestOf(getEvent(eventId)!);
      const change = applyActions(own, actions);
      const done = await onChange("Making that change.", change.list, (clean) => ({
        ...repairing(clean, before.plan),
        ...(change.seekWarmth.length ? { seekWarmth: change.seekWarmth } : {}),
      }));
      if (done.result.status === "CONFLICT" && attempt === 1 && (await refreshPlan(eventId))) continue;
      const plan = done.result.plan;
      if (done.result.status !== "SOLVED" || !plan) return whyNot(done);
      setUndo({ list: own, plan: before.plan, version: plan.version, said });
      const first = [...change.about].find((g) => plan.assignments[g]);
      if (first) onShow(plan.assignments[first], change.about.size === 1 ? first : undefined);
      return whatHappened(actions, change, before, { request: done.request, plan });
    }
  }

  async function takeBack(): Promise<string> {
    const now = loadedPlan(eventId)!;
    if (!undo || undo.version !== now.plan.version) return "There is nothing to undo. The plan has changed since, or nothing was asked yet.";
    const done = await onChange("Undoing the last change.", undo.list, (clean) => backTo(clean, undo.plan, now.plan));
    if (done.result.status !== "SOLVED") return whyNot(done);
    setUndo(null);
    return `Undone: \u201c${undo.said.replace(/[.!]+$/, "")}\u201d. Everyone is back where they were.`;
  }

  function toggleMic() {
    if (mic.current) return mic.current.finish();
    setOpen(true);
    setText("");
    const session = listen(setText, (heard, problem) => {
      mic.current = null;
      setListening(null);
      if (problem) setTurns((t) => [...t, { role: "assistant", text: problem }]);
      else void send(heard, true);
    });
    mic.current = session;
    setListening(session);
  }

  function toggleAloud() {
    if (aloud) hush();
    setAloud(!aloud);
    try {
      localStorage.setItem(ALOUD_KEY, aloud ? "no" : "yes");
    } catch {
      // Storage is blocked. The choice lasts until the page closes.
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(text);
  }

  // The card stays small: only the latest question and what came of it.
  const shown = turns.slice(Math.max(0, turns.map((t) => t.role).lastIndexOf("user")));
  return (
    <section className={`talk${open ? " is-open" : ""}`} aria-label="Seating assistant">
      <div className="talk__card">
        <header className="talk__head">
          <h2>Ask me</h2>
          {canListen() && (
            <button type="button" className="iconbtn" aria-pressed={aloud} aria-label="Read answers aloud" title="Read answers aloud" onClick={toggleAloud}>
              <Icon name={aloud ? "sound" : "muted"} />
            </button>
          )}
          <button type="button" className="iconbtn talk__close" aria-label="Close the assistant" onClick={() => (setOpen(false), hush())}>
            <Icon name="close" />
          </button>
        </header>
        <div className="talk__words" role="log">
          {shown.map((t, i) => (
            <p key={turns.length - shown.length + i} className={`talk__${t.role}`}>
              <span className="sr-only">{t.role === "user" ? "You: " : "Assistant: "}</span>
              {t.text}
            </p>
          ))}
          {thinking && (
            <p className="talk__wait mut">
              <span className="spin" aria-hidden="true" /> {working ? "Changing the plan" : "Thinking"}
            </p>
          )}
          {canUndo && !busy && (
            <button type="button" className="btn talk__undo" onClick={() => send("Undo")}>
              <Icon name="undo" /> Undo
            </button>
          )}
          {turns.length === 0 && <p>Tell me what to change, or ask about anyone. Every rule is checked before a guest moves.</p>}
          {(turns.length === 0 || ideas) && (
            <ul className="talk__try" aria-label="Examples">
              {examples(current).map((e) => (
                <li key={e}>
                  <button type="button" className="link" disabled={busy} onClick={() => send(e)}>
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {turns.length > 0 && !ideas && !busy && (
            <button type="button" className="link talk__more" onClick={() => setIdeas(true)}>
              What can I ask?
            </button>
          )}
        </div>
      </div>
      <form className="talk__bar" onSubmit={submit}>
        {canListen() && (
          <button
            type="button"
            className={`talk__mic ${listening ? "is-on" : ""}`}
            aria-label={listening ? "Stop listening" : "Talk to the assistant"}
            aria-pressed={!!listening}
            disabled={busy}
            onClick={toggleMic}
          >
            <Icon name="mic" />
          </button>
        )}
        <label className="sr-only" htmlFor={id}>
          Tell the assistant what to change
        </label>
        <input
          id={id}
          value={text}
          maxLength={500}
          autoComplete="off"
          readOnly={!!listening}
          placeholder={listening ? "Listening" : canListen() ? "Ask, or say a change" : "Ask, or type a change"}
          onFocus={() => setOpen(true)}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="iconbtn iconbtn--ring" aria-label="Send" disabled={busy || !!listening || !text.trim()}>
          <Icon name="send" />
        </button>
      </form>
    </section>
  );
}
