// Puts the 3D character on the page. A still picture shows first, and stays when a device can't draw 3D smoothly.
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../hooks";
import face from "./face.webp";
import faceBlink from "./face-blink.webp";
import half from "./half.webp";
import whole from "./whole.webp";
import type { Figure } from "./figure";
import type { Mood, View } from "./look";
import { peekTalk } from "./talk";

/** The face on the button: a picture that blinks, so it costs the page nothing. */
export function Face({ size }: { size: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const t = window.setInterval(() => {
      ref.current?.classList.add("is-blink");
      window.setTimeout(() => ref.current?.classList.remove("is-blink"), 150);
    }, 5_000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <span ref={ref} className="tface" aria-hidden="true">
      <img src={face} width={size} height={size} alt="" />
      <img src={faceBlink} width={size} height={size} alt="" />
    </span>
  );
}

const GAP = 24; // about 40 pictures a second: smooth, and easy on the battery
export function Stage({ mood, view, wave }: { mood: Mood; view: Exclude<View, "head">; wave: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ mood, view, wave });
  now.current = { mood, view, wave };
  const redraw = useRef<(() => void) | null>(null);
  const reduced = useReducedMotion();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = canvas.current!;
    let fig: Figure | null = null;
    let frame = 0;
    let over = false;
    let t = 0;
    let last = 0;
    let busy = performance.now();
    let [seen, late] = [0, 0];
    const quit = () => {
      over = true;
      cancelAnimationFrame(frame);
      redraw.current = null;
      setReady(false);
    };
    const tell = () => {
      const s = peekTalk();
      const n = now.current;
      fig!.set({ mood: n.mood, view: n.view, wave: n.wave, mouth: s.on && n.mood === "talking" ? s.mouth : null });
    };
    const fit = () => {
      if (!fig || !el.clientWidth || !el.clientHeight) return;
      fig.size(el.clientWidth, el.clientHeight);
      if (reduced) redraw.current?.();
      else fig.draw(t, 0);
    };
    const loop = (ms: number) => {
      if (over) return;
      frame = requestAnimationFrame(loop);
      const gap = ms - last;
      if (now.current.mood !== "idle") busy = ms;
      // nobody is doing anything: move on slowly, to save battery
      if (gap < (ms - busy > 15_000 ? 80 : GAP)) return;
      last = ms;
      const dt = Math.min(0.1, gap / 1000);
      t += dt;
      tell();
      fig!.draw(t, dt);
      // a device that can't keep up gets the still picture instead of a stutter
      if (gap < 1_000 && ++seen > 10 && seen < 90 && gap > 110 && ++late > 30) quit();
    };
    const look = (e: PointerEvent) => {
      busy = performance.now();
      const b = el.getBoundingClientRect();
      const [dx, dy] = [e.clientX - (b.left + b.width * 0.6), e.clientY - (b.top + b.height * 0.35)];
      const far = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, far / 320);
      fig?.look((dx / far) * k, (-dy / far) * k);
    };
    const sizes = new ResizeObserver(fit);
    el.addEventListener("webglcontextlost", quit);
    import("./figure").then(
      ({ makeFigure }) => {
        if (over) return;
        try {
          fig = makeFigure(el);
        } catch {
          return; // no 3D here: the picture stays
        }
        if (reduced) {
          redraw.current = () => {
            tell();
            for (let i = 0; i < 4; i++) fig!.draw(1, 1);
          };
          redraw.current();
        } else {
          window.addEventListener("pointermove", look, { passive: true });
          frame = requestAnimationFrame(loop);
        }
        fit();
        sizes.observe(el);
        setReady(true);
      },
      () => undefined,
    );
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      sizes.disconnect();
      window.removeEventListener("pointermove", look);
      el.removeEventListener("webglcontextlost", quit);
      redraw.current = null;
      fig?.end();
    };
  }, [reduced]);
  useEffect(() => redraw.current?.(), [mood, view]);

  return (
    <div className={`stage stage--${view} is-${mood} ${ready ? "is-ready" : ""}`} aria-hidden="true">
      <canvas ref={canvas} />
      <img src={view === "full" ? whole : half} alt="" />
    </div>
  );
}
