import { useState } from "react";
import { Modal } from "./ui";

export const FLOOR_LOOKS = {
  dots: { label: "Seat dots", detail: "A dot for every chair. Best for an overview." },
  initials: { label: "Seat initials", detail: "Each chair carries the guest's initials." },
  ring: { label: "Occupancy ring", detail: "A ring that closes as the table fills up." },
  list: { label: "Table list", detail: "Rows instead of a drawing. Best with a screen reader." },
} as const;

export type Look = keyof typeof FLOOR_LOOKS;

const STORAGE_KEY = "shaadi-seating.look";

export function savedLook(): Look {
  try {
    const look = localStorage.getItem(STORAGE_KEY);
    if (look && look in FLOOR_LOOKS) return look as Look;
  } catch {
    // Storage is blocked. Use the default.
  }
  return "dots";
}

export function StyleDialog({ look, onChoose, onClose }: { look: Look; onChoose: (look: Look) => void; onClose: () => void }) {
  const [choice, setChoice] = useState(look);
  function apply() {
    try {
      localStorage.setItem(STORAGE_KEY, choice);
    } catch {
      // The choice still applies until the page is closed.
    }
    onChoose(choice);
    onClose();
  }
  return (
    <Modal
      title="Table style"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={apply}>
            Apply style
          </button>
        </>
      }
    >
      <fieldset className="options options--2">
        <legend className="sr-only">Table style</legend>
        {(Object.keys(FLOOR_LOOKS) as Look[]).map((key) => (
          <label key={key} className="option">
            <input type="radio" name="look" checked={choice === key} onChange={() => setChoice(key)} />
            <span>
              <b>{FLOOR_LOOKS[key].label}</b>
              <span className="mut">{FLOOR_LOOKS[key].detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Modal>
  );
}
