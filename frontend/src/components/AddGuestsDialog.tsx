import { useState } from "react";
import type { SolveRequest } from "../api/types";
import { GuestUpload, type Upload } from "./GuestUpload";
import { Modal } from "./ui";

interface Props {
  existing: SolveRequest;
  hasPlan: boolean;
  onAdd: (added: Pick<SolveRequest, "guests" | "parties">) => void;
  onClose: () => void;
}

export function AddGuestsDialog({ existing, hasPlan, onAdd, onClose }: Props) {
  const [upload, setUpload] = useState<Upload | null>(null);
  const count = upload?.list.guests.length ?? 0;
  const ready = !!upload && count > 0 && upload.list.problems.length === 0;
  return (
    <Modal
      title="Add guests"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={!ready} onClick={() => upload && onAdd(upload.list)}>
            {ready ? `Seat ${count} ${count === 1 ? "guest" : "guests"}` : "Seat guests"}
          </button>
        </>
      }
    >
      <p className="mut">
        {hasPlan
          ? "Upload only the new guests. They are fitted into the current plan, and as few people as possible change tables."
          : "Upload only the new guests. They join the guest list, and everyone is seated together."}
      </p>
      <GuestUpload existing={existing} upload={upload} onChange={setUpload} />
    </Modal>
  );
}
