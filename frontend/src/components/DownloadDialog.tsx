import { useState } from "react";
import type { StoredEvent } from "../lib/events";
import { saveFile, toCsv } from "../lib/guestList";
import type { TableView } from "../lib/plan";
import { seatIndex } from "../lib/plan";
import { go, links } from "../lib/route";
import { MEAL_LABELS } from "../lib/meals";
import { Alert, Icon, Modal } from "./ui";

const SHEETS = {
  chart: { label: "Seating chart", paper: "A3", detail: "The hall from above, with every name at their table. For the entrance." },
  index: { label: "Find your seat", paper: "A4", detail: "Every guest from A to Z with their table number. For the welcome desk." },
  cards: { label: "Table cards", paper: "A4, two cards a page", detail: "One card for each table, with its guests and their needs." },
  meals: { label: "Kitchen sheet", paper: "A4", detail: "How many veg, Jain and non-veg plates each table needs. For the caterers." },
  poster: { label: "QR poster", paper: "A4", detail: "Guests scan it with their phone, type their name and see their table." },
} as const;

type Sheet = keyof typeof SHEETS;

/** Guest, family, table and needs, for caterers or for editing in Excel. */
export function planCsv(views: TableView[]): string {
  const yes = (b: boolean) => (b ? "yes" : "no");
  return toCsv([
    ["table", "name", "family", "elderly", "wheelchair", "warmth_priority", "keep_apart", "rsvp", "meal"],
    ...views.flatMap((t) =>
      t.guests.map((g) => [
        t.name,
        g.name,
        g.partyName ?? "",
        yes(g.elderly),
        yes(g.wheelchair),
        yes(g.warmthPriority),
        g.apartFrom.join("; "),
        g.tentative ? "pending" : "yes",
        g.meal ? MEAL_LABELS[g.meal].toLowerCase() : "",
      ]),
    ),
  ]);
}

interface Props {
  event: StoredEvent;
  views: TableView[];
  version: number;
  onClose: () => void;
}

export function DownloadDialog({ event, views, version, onClose }: Props) {
  const [sheets, setSheets] = useState<Record<Sheet, boolean>>({
    chart: true,
    index: true,
    cards: true,
    meals: views.some((t) => t.guests.some((g) => g.meal)),
    poster: true,
  });
  const [mono, setMono] = useState(false);
  const [needs, setNeeds] = useState(true);
  const [pending, setPending] = useState(false);
  const chosen = (Object.keys(SHEETS) as Sheet[]).filter((s) => sheets[s]);
  const repeated = new Set(
    seatIndex(views)
      .filter((e) => e.companion)
      .map((e) => e.name.toLocaleLowerCase()),
  ).size;

  function saveSpreadsheet() {
    const slug = event.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "event";
    saveFile(`${slug}-seating-v${version}.csv`, planCsv(views));
  }

  function preview() {
    go(
      links.print(event.id, {
        sheets: chosen.join(","),
        ink: mono ? "mono" : "colour",
        needs: needs ? "1" : "0",
        pending: pending ? "1" : "0",
      }),
    );
  }

  return (
    <Modal
      title="Download the seating plan"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={saveSpreadsheet}>
            <Icon name="download" /> Spreadsheet (CSV)
          </button>
          <button type="button" className="btn btn--primary" disabled={!chosen.length} onClick={preview}>
            <Icon name="print" /> Preview and print
          </button>
        </>
      }
    >
      <p className="mut">Made from version {version}. In the print window you can also choose Save as PDF.</p>
      <fieldset className="options options--2">
        <legend className="field__label">Sheets to print</legend>
        {(Object.keys(SHEETS) as Sheet[]).map((s) => (
          <label key={s} className="option">
            <input type="checkbox" checked={sheets[s]} onChange={(e) => setSheets({ ...sheets, [s]: e.target.checked })} />
            <span>
              <b>{SHEETS[s].label}</b>
              <span className="mut">{SHEETS[s].detail}</span>
              <span className="paper">{SHEETS[s].paper}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="fields">
        <fieldset className="plain">
          <legend className="field__label">Ink</legend>
          <label>
            <input type="radio" name="ink" checked={!mono} onChange={() => setMono(false)} /> Colour, with warmth as a tint
          </label>
          <label>
            <input type="radio" name="ink" checked={mono} onChange={() => setMono(true)} /> Black and white
          </label>
        </fieldset>
        <fieldset className="plain">
          <legend className="field__label">Show on the table cards</legend>
          <label>
            <input type="checkbox" checked={needs} onChange={(e) => setNeeds(e.target.checked)} /> Needs and meals, for the serving staff
          </label>
          <label>
            <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Who hasn't replied yet
          </label>
        </fieldset>
      </div>
      {repeated > 0 && (
        <Alert tone="info">
          <p>
            {repeated} {repeated === 1 ? "name belongs" : "names belong"} to more than one guest. The A to Z list adds someone from the same table,
            such as "with Lakshmi", so nobody goes to the wrong one.
          </p>
        </Alert>
      )}
    </Modal>
  );
}
