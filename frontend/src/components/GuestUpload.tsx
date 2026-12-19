import { useId, useRef, useState } from "react";
import type { Guest, Party } from "../api/types";
import { COLUMNS, type GuestList, decodeText, readGuestList, saveFile } from "../lib/guestList";
import template from "../../../data/templates/guest-list-template.csv?raw";
import { Alert, Icon } from "./ui";

export interface Upload {
  file: string;
  size: number;
  list: GuestList;
}

const MAX_SHOWN = 6;

interface Props {
  /** The event's current list, when these guests are being added to it. */
  existing?: { guests: Guest[]; parties?: Party[] };
  upload: Upload | null;
  onChange: (upload: Upload | null) => void;
}

export function GuestUpload({ existing, upload, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const help = useId();

  async function read(file: File | undefined) {
    if (!file) return;
    const list = readGuestList(decodeText(await file.arrayBuffer()), existing);
    onChange({ file: file.name, size: file.size, list });
  }

  const problems = upload?.list.problems ?? [];
  const count = upload?.list.guests.length ?? 0;
  return (
    <div className="upload">
      <div
        className={`drop${over ? " drop--over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void read(e.dataTransfer.files[0]);
        }}
      >
        <button type="button" className="btn" aria-describedby={help} onClick={() => input.current?.click()}>
          <Icon name="upload" /> Choose file
        </button>
        <p className="mut">
          <span id={help}>Or drop it here. A CSV with one row per guest, up to 2,000 guests.</span>{" "}
          <button type="button" className="link" onClick={() => saveFile("guest-list-template.csv", `\uFEFF${template}`)}>
            Download the template
          </button>
        </p>
        <input
          ref={input}
          type="file"
          hidden
          accept=".csv,text/csv"
          aria-label="Guest list file"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = ""; // so the same file can be chosen again after fixing it
          }}
        />
      </div>

      {upload && (
        <div className="filechip">
          <Icon name="file" />
          <span>
            <b>{upload.file}</b>
            <span className="mut">
              {Math.max(1, Math.round(upload.size / 1024))} KB, {count} {count === 1 ? "row" : "rows"}
            </span>
          </span>
          <button type="button" className="iconbtn" aria-label={`Remove ${upload.file}`} onClick={() => onChange(null)}>
            <Icon name="close" />
          </button>
        </div>
      )}

      {problems.length > 0 && (
        <Alert tone="error" title={problems.length === 1 ? "1 thing to fix" : `${problems.length} things to fix`}>
          <ul>
            {problems.slice(0, MAX_SHOWN).map((p) => (
              <li key={p}>{p}</li>
            ))}
            {problems.length > MAX_SHOWN && <li>And {problems.length - MAX_SHOWN} more.</li>}
          </ul>
          <p>Fix the file and choose it again.</p>
        </Alert>
      )}
      {upload && problems.length === 0 && <Alert tone="ok" title={`${count} ${count === 1 ? "guest" : "guests"} read with no errors.`} />}

      <details className="more">
        <summary>Columns in the file</summary>
        <div className="scroll">
          <table className="list list--tight">
            <thead>
              <tr>
                <th scope="col">Column</th>
                <th scope="col">Required</th>
                <th scope="col">Values</th>
              </tr>
            </thead>
            <tbody>
              {COLUMNS.map((c) => (
                <tr key={c.name}>
                  <th scope="row">
                    <code>{c.name}</code>
                  </th>
                  <td>{c.required ? "Yes" : "No"}</td>
                  <td>{c.values}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
