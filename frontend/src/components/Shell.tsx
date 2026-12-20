import { type ReactNode, useState } from "react";
import { links } from "../lib/route";
import { setTheme, useTheme } from "../lib/theme";
import { HowItWorks } from "./HowItWorks";
import { Icon, Mark } from "./ui";

export interface Crumb {
  label: string;
  href?: string;
}

export function ThemeButton() {
  const other = useTheme() === "dark" ? "light" : "dark";
  return (
    <button type="button" className="iconbtn" aria-label={`Use the ${other} theme`} title={`Use the ${other} theme`} onClick={() => setTheme(other)}>
      <Icon name={other === "light" ? "sun" : "moon"} />
    </button>
  );
}

export function Shell({ crumbs, children }: { crumbs: Crumb[]; children: ReactNode }) {
  const [info, setInfo] = useState(false);
  return (
    <>
      <nav className="top" aria-label="Top">
        <div className="top__in">
          <a className="brand" href={links.events}>
            <Mark />
            Shaadi Seating
          </a>
          <a className="top__link" href={links.events} aria-current={crumbs.length === 1 && crumbs[0].label === "Events" ? "page" : undefined}>
            All events
          </a>
          <button type="button" className="top__link" onClick={() => setInfo(true)}>
            How it works
          </button>
          <ThemeButton />
        </div>
      </nav>
      {crumbs.length > 1 && (
        <nav className="crumbs" aria-label="Breadcrumbs">
          <ol>
            {crumbs.map((c) => (
              <li key={c.label}>{c.href ? <a href={c.href}>{c.label}</a> : <span aria-current="page">{c.label}</span>}</li>
            ))}
          </ol>
        </nav>
      )}
      <main>{children}</main>
      {info && <HowItWorks onClose={() => setInfo(false)} />}
    </>
  );
}
