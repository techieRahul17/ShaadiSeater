import { useEffect, useMemo, useRef, useState } from "react";
import type { ConstraintCheck, TableView } from "../lib/plan";
import { useMediaQuery } from "../lib/useMediaQuery";
import { PACE, type Walker, placeAt, walkers } from "../lib/walk";
import { FloorView, doorOf, layOut } from "./FloorView";
import { Stage } from "./Stage";
import { Icon, Status } from "./ui";

const GLOW = { wheelchair: "#74b7ff", warm: "#f2a33a", other: "#dfe7f1" };
const WAVES = {
  wheelchair: "Wheelchair users and their families first, to step-free tables.",
  warm: "Now the families with elders, who sit in the warm.",
  other: "And here comes everybody else.",
};

/** The doors open, and every guest walks to the chair the plan gave them. */
export function Arrivals({ name, views, checks, onClose }: { name: string; views: TableView[]; checks: ConstraintCheck[]; onClose: () => void }) {
  // The plan as it was when the doors opened, even if a reply changes it meanwhile.
  const [tables] = useState(views);
  const sideways = useMediaQuery("(max-width: 640px)");
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [show, setShow] = useState(0);
  const [seated, setSeated] = useState<Set<string>>(new Set());
  const [wave, setWave] = useState<Walker["wave"]>("wheelchair");
  const canvas = useRef<HTMLCanvasElement>(null);

  const { crowd, size } = useMemo(() => {
    const { at, width, height } = layOut(tables, sideways);
    const door = doorOf(tables, at, sideways) ?? (sideways ? height : width) / 2;
    return { crowd: walkers(tables, at, door, sideways), size: { width, height } };
  }, [tables, sideways]);
  const done = seated.size === crowd.length;

  useEffect(() => {
    const pen = still ? null : canvas.current?.getContext("2d");
    if (!pen) {
      setSeated(new Set(crowd.map((w) => w.id)));
      return;
    }
    const box = pen.canvas;
    const opened = performance.now();
    let frame = 0;
    let told = -1;
    setSeated(new Set());
    if (crowd.length) setWave(crowd[0].wave);

    const draw = () => {
      const time = (performance.now() - opened) / 1000;
      const ratio = window.devicePixelRatio || 1;
      const w = Math.round(box.clientWidth * ratio);
      const h = Math.round(box.clientHeight * ratio);
      if (box.width !== w || box.height !== h) {
        box.width = w;
        box.height = h;
      }
      // Fade the last frame instead of clearing it, which leaves a trail of light.
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.globalCompositeOperation = "destination-out";
      pen.fillStyle = "rgb(0 0 0 / 14%)";
      pen.fillRect(0, 0, w, h);
      pen.globalCompositeOperation = "source-over";
      // The drawing underneath is centred in the same box.
      const scale = Math.min(w / size.width, h / size.height);
      pen.setTransform(scale, 0, 0, scale, (w - size.width * scale) / 2, (h - size.height * scale) / 2);

      const here: string[] = [];
      let last: Walker | undefined;
      for (const guest of crowd) {
        if (time < guest.starts) break;
        last = guest;
        const walked = (time - guest.starts) * PACE;
        if (walked >= guest.length) {
          here.push(guest.id);
          continue;
        }
        const p = placeAt(guest, walked);
        pen.fillStyle = GLOW[guest.kind];
        pen.beginPath();
        pen.arc(p.x, p.y, guest.kind === "other" ? 3.6 : 5, 0, 2 * Math.PI);
        pen.fill();
      }

      const all = here.length === crowd.length;
      const tick = Math.floor(time * 10);
      if (tick !== told || all) {
        told = tick;
        setSeated((now) => (now.size === here.length ? now : new Set(here)));
        if (last) setWave(last.wave);
      }
      if (all) {
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.clearRect(0, 0, w, h);
      } else frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [crowd, size, still, show]);

  return (
    <Stage
      title={name}
      onClose={onClose}
      room={
        <>
          <FloorView tables={tables} present={seated} planKey={show} />
          <canvas ref={canvas} aria-hidden="true" />
        </>
      }
    >
      <p className="stage__count">
        <b>{seated.size}</b> of {crowd.length} guests in their seats
      </p>
      {done ? (
        <>
          <p className="stage__say" role="status">
            Everyone has a seat.
          </p>
          <ul className="stage__facts">
            {checks
              .filter((c) => c.total > 0)
              .map((c) => (
                <li key={c.need}>
                  <Status tone={c.ok === c.total ? "ok" : "error"} icon={c.ok === c.total ? "ok" : "error"}>
                    {c.label}: {c.ok} of {c.total} met
                  </Status>
                </li>
              ))}
          </ul>
          <button type="button" className="btn btn--primary" onClick={() => setShow(show + 1)}>
            <Icon name="undo" /> Watch again
          </button>
        </>
      ) : (
        <>
          <p className="stage__say">{WAVES[wave]}</p>
          <ul className="stage__key" aria-label="Key">
            <li>
              <i style={{ background: GLOW.wheelchair }} /> Uses a wheelchair
            </li>
            <li>
              <i style={{ background: GLOW.warm }} /> Needs a warm seat
            </li>
            <li>
              <i style={{ background: GLOW.other }} /> Everyone else
            </li>
          </ul>
        </>
      )}
    </Stage>
  );
}
