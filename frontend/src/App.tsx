import { useEffect } from "react";
import { getEvent } from "./lib/events";
import { links, parseRoute, useHash } from "./lib/route";
import { AdminPage } from "./pages/AdminPage";
import { EventsPage } from "./pages/EventsPage";
import { PlanPage } from "./pages/PlanPage";
import { PrintPage } from "./pages/PrintPage";
import { SeatPage } from "./pages/SeatPage";
import { WizardPage } from "./pages/WizardPage";

export default function App() {
  const route = parseRoute(useHash());
  const id = "id" in route ? route.id : undefined;
  const event = id ? getEvent(id) : undefined;
  // Only events made in this browser have a hall description to edit.
  const locked = route.page === "edit" && !event?.hall;

  useEffect(() => {
    const names = { events: "Events", create: "Create event", admin: "AWS costs", edit: "Edit event", plan: event?.name ?? "Seating plan", print: "Print", seat: `Find your seat${event ? ` - ${event.name}` : ""}` };
    document.title = `${names[route.page]} - Shaadi Seating`;
  }, [route.page, event?.name]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.page, id]);

  useEffect(() => {
    if (locked && id) window.location.replace(links.plan(id));
  }, [locked, id]);

  switch (route.page) {
    case "create":
      return <WizardPage key="new" />;
    case "edit":
      return locked ? null : <WizardPage key={route.id} event={event} />;
    case "plan":
      return <PlanPage key={route.id} id={route.id} />;
    case "seat":
      return <SeatPage key={`${route.id}?${route.params}`} id={route.id} params={route.params} />;
    case "admin":
      return <AdminPage />;
    case "print":
      return <PrintPage key={route.id} id={route.id} params={route.params} />;
    default:
      return <EventsPage />;
  }
}
