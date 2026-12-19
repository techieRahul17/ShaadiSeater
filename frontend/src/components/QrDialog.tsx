import { useState } from "react";
import type { StoredEvent } from "../lib/events";
import { go, guestUrl, links, servedLocally } from "../lib/route";
import { QrCode } from "./QrCode";
import { Alert, Icon, Modal } from "./ui";

/** A code guests scan to find their own seat. Big enough to scan from a projector. */
export function QrDialog({ event, onClose }: { event: StoredEvent; onClose: () => void }) {
  const url = guestUrl(event.id);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <Modal
      title="Guests find their own seat"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={copy}>
            <Icon name="copy" /> {copied === "yes" ? "Link copied" : "Copy link"}
          </button>
          <a className="btn" href={url} target="_blank" rel="noreferrer">
            Open the guest page
          </a>
          <button type="button" className="btn btn--primary" onClick={() => go(links.print(event.id, { sheets: "poster" }))}>
            <Icon name="print" /> Print a poster
          </button>
        </>
      }
    >
      <div className="qrshow">
        <QrCode value={url} label={`QR code that opens ${url}`} className="qrshow__code" />
        <div className="qrshow__text">
          <ol className="numbered">
            <li>
              <strong>Scan with a phone camera</strong>
              <span className="mut">No app to install.</span>
            </li>
            <li>
              <strong>Type a name</strong>
              <span className="mut">First or last name. Accents and capitals don't matter.</span>
            </li>
            <li>
              <strong>See the table</strong>
              <span className="mut">Its number, who else sits there, and where it is in the hall.</span>
            </li>
          </ol>
          <p className="qrshow__url">
            <code>{url}</code>
          </p>
          {copied === "no" && <p className="mut">This browser didn't allow copying. Select the link above instead.</p>}
        </div>
      </div>
      {servedLocally() ? (
        <Alert tone="info" title="Phones can't open this link yet">
          <p>
            This site is running on this computer only. Open the plan on the deployed site to show a code that works on any phone. It always shows
            the latest saved version.
          </p>
        </Alert>
      ) : (
        <p className="mut">The page always shows the latest saved plan, so the code stays the same after a late RSVP.</p>
      )}
    </Modal>
  );
}
