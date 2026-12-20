import { type ReactNode, useEffect, useId, useRef } from "react";
import { Icon, Mark } from "./ui";

/** The hall on the whole screen, in the dark, with something happening in it. */
export function Stage({ title, onClose, room, children }: { title: string; onClose: () => void; room: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} className="stage" aria-labelledby={id} onClose={onClose}>
      <header className="stage__head">
        <Mark />
        <h2 id={id}>{title}</h2>
        <button type="button" className="iconbtn" aria-label="Close" title="Close" onClick={() => ref.current?.close()}>
          <Icon name="close" />
        </button>
      </header>
      <div className="stage__room">{room}</div>
      <div className="stage__side">{children}</div>
    </dialog>
  );
}
