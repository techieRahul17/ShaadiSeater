import { useSyncExternalStore } from "react";

// Hash routes, because Amplify serves a plain static folder with no rewrite rules.
export type Route =
  | { page: "events" }
  | { page: "create" }
  | { page: "plan"; id: string }
  | { page: "edit"; id: string }
  | { page: "print"; id: string; params: URLSearchParams };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [root, rawId, action] = path.split("/");
  if (root !== "events" || !rawId) return { page: "events" };
  if (rawId === "new") return { page: "create" };
  let id = rawId;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    // A mistyped link. Use it as it is, and the plan page will say it can't find the event.
  }
  if (action === "edit") return { page: "edit", id };
  if (action === "print") return { page: "print", id, params: new URLSearchParams(query) };
  return { page: "plan", id };
}

export const links = {
  events: "#/events",
  create: "#/events/new",
  plan: (id: string) => `#/events/${encodeURIComponent(id)}`,
  edit: (id: string) => `#/events/${encodeURIComponent(id)}/edit`,
  print: (id: string, params: Record<string, string>) =>
    `#/events/${encodeURIComponent(id)}/print?${new URLSearchParams(params)}`,
};

export function go(href: string) {
  window.location.hash = href;
}

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash);
