import { useSyncExternalStore } from "react";

// Hash routes, because Amplify serves a plain static folder with no rewrite rules.
export type Route =
  | { page: "events" }
  | { page: "create" }
  | { page: "admin" }
  | { page: "plan"; id: string }
  | { page: "edit"; id: string }
  | { page: "seat"; id: string; params: URLSearchParams }
  | { page: "print"; id: string; params: URLSearchParams };

/** Whose seats a personal link opens on. Ids only, so no names end up in a link. */
export type SeatFor = { family: string } | { guest: string };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [root, rawId, action] = path.split("/");
  if (root === "admin") return { page: "admin" };
  if (root !== "events" || !rawId) return { page: "events" };
  if (rawId === "new") return { page: "create" };
  let id = rawId;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    // A mistyped link. Use it as it is, and the plan page will say it can't find the event.
  }
  if (action === "edit") return { page: "edit", id };
  if (action === "seat") return { page: "seat", id, params: new URLSearchParams(query) };
  if (action === "print") return { page: "print", id, params: new URLSearchParams(query) };
  return { page: "plan", id };
}

export const links = {
  events: "#/events",
  create: "#/events/new",
  plan: (id: string) => `#/events/${encodeURIComponent(id)}`,
  edit: (id: string) => `#/events/${encodeURIComponent(id)}/edit`,
  /** The guests' own page: type a name, see the table. What the QR code opens. */
  seat: (id: string, who?: SeatFor) => `#/events/${encodeURIComponent(id)}/seat${who ? `?${new URLSearchParams(who)}` : ""}`,
  print: (id: string, params: Record<string, string>) =>
    `#/events/${encodeURIComponent(id)}/print?${new URLSearchParams(params)}`,
};

/** A full link to the guests' page, for a QR code or to send around. */
export function guestUrl(id: string, who?: SeatFor): string {
  return `${window.location.origin}${window.location.pathname}${links.seat(id, who)}`;
}

/** Phones scanning a code can't reach a page served from this computer only. */
export function servedLocally(): boolean {
  return /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(window.location.hostname);
}

export function go(href: string) {
  window.location.hash = href;
}

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash);
