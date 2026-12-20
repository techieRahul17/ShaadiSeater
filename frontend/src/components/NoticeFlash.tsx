import type { SolveRequest } from "../api/types";
import { readableMessage } from "../lib/plan";
import type { Attempt } from "../lib/plans";
import type { NewReplies } from "../lib/replies";
import { Alert, Flash } from "./ui";

export const people = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "guest" : "guests"}`;

export const PROBLEM_TITLES: Record<string, string> = {
  OVER_CAPACITY: "Too many guests",
  NOT_ENOUGH_ACCESSIBLE: "Too few step-free seats",
  PARTY_TOO_LARGE: "Family too large for any table",
  PARTY_TOO_LARGE_FOR_ACCESSIBLE: "Family too large for a step-free table",
  KEEP_APART_IN_FAMILY: "Two rules contradict each other",
  COULD_NOT_PLACE: "Some guests don't fit",
};

/** How a guest list becomes what the solver is asked. */
export type Build = "latest" | ((clean: SolveRequest) => SolveRequest);

export type Notice =
  | { kind: "solved"; incremental: boolean; seated: number; added: number; moved: number; seconds: number; version: number }
  /** ``trial``: the impossible list, which isn't this event's own guest list. */
  | { kind: "refused"; attempt: Attempt; trial: boolean; list: SolveRequest; build: Build }
  | { kind: "replies"; news: NewReplies }
  /** Another planner saved. */
  | { kind: "newer"; version: number }
  | { kind: "conflict" }
  | { kind: "error"; text: string };

interface Props {
  notice: Notice;
  hasPlan: boolean;
  editHref?: string;
  onReload: () => void;
  onDismiss: () => void;
}

/** What the last action did, at the top of the page. */
export function NoticeFlash({ notice, hasPlan, editHref, onReload, onDismiss }: Props) {
  if (notice.kind === "solved") {
    const { incremental, added, moved, seated, version } = notice;
    const seconds = notice.seconds.toFixed(1);
    return incremental ? (
      <Flash tone="ok" title={`${added} more seated, only ${moved} moved.`} onDismiss={onDismiss}>
        The other {people(seated - added - moved)} kept their tables. Saved as version {version} in {seconds} seconds.
      </Flash>
    ) : (
      <Flash tone="ok" title="Everyone has a seat." onDismiss={onDismiss}>
        {people(seated)} seated in {seconds} seconds and saved as version {version}.
      </Flash>
    );
  }
  if (notice.kind === "replies") {
    const { said, moved, version } = notice.news;
    const coming = said.filter((s) => s.coming).length;
    const away = said.length - coming;
    const title =
      said.length === 1 ? `${said[0].name} ${said[0].coming ? "is coming." : "can't come."}` : `${people(said.length)} replied: ${coming} coming, ${away} not coming.`;
    return (
      <Flash tone="ok" title={title} onDismiss={onDismiss}>
        {away > 0 && `${away} ${away === 1 ? "seat" : "seats"} freed. `}
        {moved ? `${people(moved)} changed table to make room.` : "Nobody else moved."} Saved as version {version}.
      </Flash>
    );
  }
  if (notice.kind === "newer") {
    return (
      <Flash tone="info" title="This plan was updated." onDismiss={onDismiss}>
        Someone saved version {notice.version}. You are looking at it now.
      </Flash>
    );
  }
  if (notice.kind === "conflict") {
    return (
      <Flash
        tone="error"
        title="Someone saved a newer plan."
        action={
          <button type="button" className="btn btn--white" onClick={onReload}>
            Load the latest plan
          </button>
        }
      >
        Your change was not saved.
      </Flash>
    );
  }
  if (notice.kind === "error") {
    return (
      <Flash tone="error" title="That didn't work." onDismiss={onDismiss}>
        {notice.text}
      </Flash>
    );
  }
  const { result, request } = notice.attempt;
  const problems = result.problems ?? [];
  return (
    <div className="refused">
      <Flash
        tone="error"
        title={result.status === "INVALID" ? "This guest list has mistakes." : "This guest list can't be seated."}
        onDismiss={onDismiss}
        action={
          editHref && !notice.trial ? (
            <a className="btn btn--white" href={editHref}>
              Edit event
            </a>
          ) : undefined
        }
      >
        Nothing was saved{hasPlan && ", and the plan below hasn't changed"}. {result.status === "INVALID" ? "Fix this first:" : "Here is why:"}
      </Flash>
      {problems.map((p) => (
        <Alert key={p.code + p.message} tone="error" title={PROBLEM_TITLES[p.code] ?? "Needs fixing"}>
          <p>{readableMessage(p, request)}</p>
        </Alert>
      ))}
    </div>
  );
}
