import { useState } from "react";
import type { SolveRequest } from "../api/types";
import { countOf, newDraft, readFamily } from "../lib/familyForm";
import { type AddBy, AddByTabs, GuestForm } from "./GuestForm";
import { GuestUpload, type Upload } from "./GuestUpload";
import { Modal } from "./ui";

interface Props {
  existing: SolveRequest;
  hasPlan: boolean;
  onAdd: (added: Pick<SolveRequest, "guests" | "parties">) => void;
  onClose: () => void;
}

export function AddGuestsDialog({ existing, hasPlan, onAdd, onClose }: Props) {
  const [by, setBy] = useState<AddBy>("form");
  const [draft, setDraft] = useState(newDraft);
  const [problems, setProblems] = useState<string[]>([]);
  const [upload, setUpload] = useState<Upload | null>(null);
  const inFile = upload && upload.list.problems.length === 0 ? upload.list.guests.length : 0;
  const count = by === "form" ? countOf(draft) : inFile;

  function seat() {
    if (by === "file") return upload && onAdd(upload.list);
    const { guests, parties, problems: found } = readFamily(draft, existing);
    if (found.length) return setProblems(found);
    onAdd({ guests, parties });
  }

  return (
    <Modal
      title="Add guests"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={count === 0} onClick={seat}>
            {count ? `Seat ${count} ${count === 1 ? "guest" : "guests"}` : "Seat guests"}
          </button>
        </>
      }
    >
      <AddByTabs by={by} onChange={setBy} />
      <p className="mut">
        {hasPlan
          ? "Add only the new guests. They are fitted into the current plan, and as few people as possible change tables."
          : "Add only the new guests. They join the guest list, and everyone is seated together."}
      </p>
      {by === "form" ? (
        <GuestForm
          existing={existing}
          draft={draft}
          problems={problems}
          onChange={(next) => {
            setDraft(next);
            setProblems([]);
          }}
        />
      ) : (
        <GuestUpload existing={existing} upload={upload} onChange={setUpload} />
      )}
    </Modal>
  );
}
