import { type FormEvent, type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { askAssistant } from "../api/client";
import type { AssistantAction, Plan, SolveRequest } from "../api/types";
import { applyActions, examples, inFull, questionFor, whatHappened, whyNot } from "../lib/assistant";
import { type Choice, type Memory, follow, remember, rememberChange } from "../lib/conversation";
import { getEvent, requestOf } from "../lib/events";
import { backTo, repairing } from "../lib/plan";
import { type Attempt, errorText, loadedPlan, options, refreshPlan } from "../lib/plans";
import { canListen, hush, listen, speak } from "../lib/speech";
import { Icon, Mark } from "./ui";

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
  /** Answers to tap, while this is the last thing said. */
  choices?: Choice[];
}

type Answer = Pick<Turn, "text" | "choices">;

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
  const [aloud, setAloud] = useState(savedAloud);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [listening, setListening] = useState<ReturnType<typeof listen> | null>(null);
  const mic = useRef<ReturnType<typeof listen> | null>(null);
  /** Who and what the conversation is about, so short answers make sense. */
  const memory = useRef<Memory>({});
  const id = useId();
  const words = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);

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

  // The newest words are the ones to read.
  useEffect(() => {
    if (words.current && turns.length) words.current.scrollTop = words.current.scrollHeight;
  }, [turns, thinking, open]);

  useImperativeHandle(ref, () => ({
    act: (actions, said) => void turn(said, () => makeChange(actions, said)),
  }));

  if (!current) return null;

  function answer(reply: string | Answer, spoken: boolean) {
    const said = typeof reply === "string" ? { text: reply } : reply;
    setTurns((t) => [...t, { role: "assistant", ...said }]);
    if (spoken && savedAloud()) speak(said.text);
  }

  async function send(message: string, spoken = false) {
    message = message.trim();
    if (!message) return;
    const history = turns.slice(-6).map(({ role, text }) => ({ role, text }));
    await turn(message, () => (UNDO.test(message) ? takeBack() : carryOut(message, history)), spoken);
  }

  async function turn(message: string, work: () => Promise<string | Answer>, spoken = false) {
    if (busy) return;
    hush();
    setText("");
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

  async function carryOut(message: string, history: Turn[]): Promise<string | Answer> {
    const before = memory.current;
    const step = follow(message, before, loadedPlan(eventId)!);
    if ("actions" in step) return makeChange(step.actions, step.text);
    if (!("ask" in step)) {
      memory.current = step.memory;
      return { text: step.reply, choices: step.choices };
    }
    const asked = await askAssistant(questionFor(step.ask, history, loadedPlan(eventId)!), options());
    if (asked.actions.length) {
      const full = step.ask === message ? null : inFull(asked.actions, requestOf(getEvent(eventId)!));
      return makeChange(asked.actions, full ?? step.ask);
    }
    const said = remember(step.ask, asked, step.memory, before, loadedPlan(eventId)!);
    memory.current = said.memory;
    if (asked.show) onShow(asked.show.tableId, asked.show.guestId);
    return { text: said.reply, choices: said.choices };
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
      // Also when it was refused, so "table 12 instead" is enough.
      memory.current = rememberChange(actions, [...change.about], loadedPlan(eventId)!);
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
    memory.current = { ...memory.current, question: undefined };
    const done = await onChange("Undoing the last change.", undo.list, (clean) => backTo(clean, undo.plan, now.plan));
    if (done.result.status !== "SOLVED") return whyNot(done);
    setUndo(null);
    return `Undone: \u201c${undo.said.charAt(0).toUpperCase()}${undo.said.slice(1).replace(/[.!]+$/, "")}\u201d. Everyone is back where they were.`;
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

  function openChat() {
    flushSync(() => setOpen(true));
    // On a phone this would bring up the keyboard, over the examples.
    if (!window.matchMedia?.("(pointer: coarse)")?.matches) box.current?.focus();
  }

  function closeChat() {
    mic.current?.cancel();
    mic.current = null;
    setListening(null);
    hush();
    flushSync(() => setOpen(false));
    launcher.current?.focus();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(text);
  }

  if (!open) {
    return (
      <section className="talk" aria-label="Seating assistant">
        <button ref={launcher} type="button" className="talk__launch" onClick={openChat}>
          <span className="talk__face" aria-hidden="true">
            <Mark />
          </span>
          <span>
            <b>Ask me</b>
            <span>{canListen() ? "Type or talk to change the plan" : "Type to change the plan"}</span>
          </span>
        </button>
      </section>
    );
  }
  return (
    <section className="talk is-open" aria-label="Seating assistant" onKeyDown={(e) => e.key === "Escape" && closeChat()}>
      <div className="talk__window">
        <header className="talk__head">
          <Mark />
          <div>
            <h2>Ask me</h2>
            <p>Every rule is checked first</p>
          </div>
          {canListen() && (
            <button type="button" className="iconbtn" aria-pressed={aloud} aria-label="Read answers aloud" title="Read answers aloud" onClick={toggleAloud}>
              <Icon name={aloud ? "sound" : "muted"} />
            </button>
          )}
          <button type="button" className="iconbtn" aria-label="Close the assistant" title="Close" onClick={closeChat}>
            <Icon name="close" />
          </button>
        </header>
        <div ref={words} className="talk__words">
          <p className="talk__assistant">Tell me what to change, or ask about anyone on the guest list. For example:</p>
          <ul className="talk__try" aria-label="Examples">
            {examples(current).map((e) => (
              <li key={e}>
                <button type="button" disabled={busy} onClick={() => send(e)}>
                  {e}
                </button>
              </li>
            ))}
          </ul>
          <div className="talk__log" role="log">
            {turns.map((t, i) => (
              <p key={i} className={`talk__${t.role}`}>
                <span className="sr-only">{t.role === "user" ? "You: " : "Assistant: "}</span>
                {t.text}
              </p>
            ))}
          </div>
          {thinking && (
            <p className="talk__wait">
              <span className="spin" aria-hidden="true" /> {working ? "Changing the plan" : "Thinking"}
            </p>
          )}
          {!busy && !!turns.at(-1)?.choices?.length && (
            <ul className="talk__try" aria-label="Answers">
              {turns.at(-1)!.choices!.map((c) => (
                <li key={c.label}>
                  <button type="button" onClick={() => send(c.say)}>
                    {c.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {canUndo && !busy && (
            <button type="button" className="btn talk__undo" onClick={() => send("Undo")}>
              <Icon name="undo" /> Undo
            </button>
          )}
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
            ref={box}
            id={id}
            value={text}
            maxLength={500}
            autoComplete="off"
            readOnly={!!listening}
            placeholder={listening ? "Listening" : "Ask, or say a change"}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="iconbtn iconbtn--ring" aria-label="Send" disabled={busy || !!listening || !text.trim()}>
            <Icon name="send" />
          </button>
        </form>
      </div>
    </section>
  );
}
