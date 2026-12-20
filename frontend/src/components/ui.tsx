import { type ReactNode, useEffect, useId, useRef } from "react";
import { links } from "../lib/route";

const ICONS = {
  ok: "M14.5 8A6.5 6.5 0 1 1 1.5 8a6.5 6.5 0 0 1 13 0zM5 8.2l2 2 4-4.4",
  error: "M14.5 8A6.5 6.5 0 1 1 1.5 8a6.5 6.5 0 0 1 13 0zM8 4.8v3.6M8 11v.1",
  info: "M14.5 8A6.5 6.5 0 1 1 1.5 8a6.5 6.5 0 0 1 13 0zM8 7.4v3.8M8 4.9V5",
  clock: "M14.5 8A6.5 6.5 0 1 1 1.5 8a6.5 6.5 0 0 1 13 0zM8 4.5V8l2.4 1.6",
  add: "M8 3v10M3 8h10",
  close: "M3.5 3.5l9 9M12.5 3.5l-9 9",
  search: "M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM10.5 10.5l3 3",
  upload: "M8 10.5v-8M4.5 6 8 2.5 11.5 6M2.5 13.5h11",
  download: "M8 2.5v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11",
  file: "M4 1.5h5l3.5 3.5v9.5H4zM9 1.5V5h3.5",
  edit: "M10.5 2.5l3 3-8 8H2.5v-3z",
  lock: "M3.5 7h9v7h-9zM5.5 7V4.5a2.5 2.5 0 0 1 5 0V7",
  print: "M4.5 5.5v-4h7v4M4.5 11.5h-3v-6h13v6h-3M4.5 9.5h7v5h-7z",
  style: "M2 4h6M12 4h2M2 12h2M8 12h6M12 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM8 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
  qr: "M2 2h4.5v4.5H2zM9.5 2H14v4.5H9.5zM2 9.5h4.5V14H2zM9.5 9.5h1.5M14 9.5V11M9.5 14H11M12.5 12.5h1.5V14",
  whatsapp: "M2 14l1-3.3A6.2 6.2 0 1 1 5.4 13zM5.8 5.4c-.3 2.6 2.2 5.1 4.8 4.8l.4-1.3-1.6-.8-.8.7c-.6-.3-1-.8-1.3-1.4l.7-.8-.8-1.6z",
  mic: "M8 1.5a2 2 0 0 1 2 2V8a2 2 0 0 1-4 0V3.5a2 2 0 0 1 2-2zM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5",
  send: "M8 13.5v-11M3.5 7 8 2.5 12.5 7",
  sound: "M2 6v4h2.5L8 13V3L4.5 6zM10.5 5.8a3.2 3.2 0 0 1 0 4.4M12.5 3.8a6 6 0 0 1 0 8.4",
  muted: "M2 6v4h2.5L8 13V3L4.5 6zM11 6l3.5 4M14.5 6 11 10",
  undo: "M5.5 3 2.5 6l3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H6",
  move: "M8 1.5v13M1.5 8h13M6 3.5l2-2 2 2M6 12.5l2 2 2-2M3.5 6l-2 2 2 2M12.5 6l2 2-2 2",
  copy: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** A round table with its guests, and the lamp in the middle. */
export function Mark() {
  const seats = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
  return (
    <svg width="24" height="24" viewBox="-12 -12 24 24" aria-hidden="true">
      <circle r="5" fill="#f2a33a" />
      {seats.map((a) => (
        <circle key={a} cx={9 * Math.cos(a)} cy={9 * Math.sin(a)} r="1.7" fill="#fff" />
      ))}
    </svg>
  );
}

export interface Crumb {
  label: string;
  href?: string;
}

export function Shell({ crumbs, children }: { crumbs: Crumb[]; children: ReactNode }) {
  return (
    <>
      <nav className="top" aria-label="Top">
        <div className="top__in">
          <a className="brand" href={links.events}>
            <Mark />
            Shaadi Seating
          </a>
        </div>
      </nav>
      <nav className="crumbs" aria-label="Breadcrumbs">
        <ol>
          {crumbs.map((c) => (
            <li key={c.label}>{c.href ? <a href={c.href}>{c.label}</a> : <span aria-current="page">{c.label}</span>}</li>
          ))}
        </ol>
      </nav>
      <main>{children}</main>
    </>
  );
}

export function PageHeader({ title, info, children, actions }: { title: string; info?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ph">
      <div>
        <h1>
          <span tabIndex={-1}>{title}</span>
          {info}
        </h1>
        {children && <p className="mut">{children}</p>}
      </div>
      {actions && <div className="acts">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  count,
  description,
  actions,
  className = "",
  children,
}: {
  title: string;
  count?: number;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={`panel ${className}`} aria-labelledby={id}>
      <div className="panel__head">
        <div>
          <h2 id={id}>
            {title}
            {count !== undefined && <span className="count"> ({count.toLocaleString("en-IN")})</span>}
          </h2>
          {description && <p className="mut">{description}</p>}
        </div>
        {actions && <div className="acts">{actions}</div>}
      </div>
      <div className="panel__body">{children}</div>
    </section>
  );
}

export function Facts({ items, columns = 4 }: { items: [string, ReactNode][]; columns?: 2 | 4 }) {
  return (
    <dl className={`facts facts--${columns}`}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Status({ tone, icon, children }: { tone: "ok" | "error" | "quiet" | "info"; icon: IconName; children: ReactNode }) {
  return (
    <span className={`status status--${tone}`}>
      <Icon name={icon} />
      <span>{children}</span>
    </span>
  );
}

export function Flash({
  tone,
  title,
  busy,
  action,
  onDismiss,
  children,
}: {
  tone: "ok" | "error" | "info";
  title: string;
  busy?: boolean;
  action?: ReactNode;
  onDismiss?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={`flash flash--${tone}`}>
      {busy ? <span className="spin" aria-hidden="true" /> : <Icon name={tone} />}
      <p>
        {/* Only the title is announced. The detail can hold a clock that runs ten times a second. */}
        <strong role="status">{title}</strong> {children}
      </p>
      {action}
      {onDismiss && (
        <button type="button" className="flash__close" aria-label="Dismiss" onClick={onDismiss}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

export function Alert({ tone, title, children }: { tone: "ok" | "error" | "info"; title?: string; children?: ReactNode }) {
  return (
    <div className={`alert alert--${tone}`} role={tone === "error" ? "alert" : undefined}>
      <Icon name={tone} />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

/** The browser's own modal dialog, which traps focus and closes on Escape. */
export function Modal({
  title,
  onClose,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onClose={onClose}
      onMouseDown={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className="modal__in">
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" className="iconbtn" aria-label="Close" onClick={() => ref.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  );
}
