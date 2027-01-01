// Tudu: Tudumm's own character. Drawn here in code, so it stays sharp at any size and every part can move.
import { memo, useEffect, useRef } from "react";

export type Mood = "idle" | "listening" | "thinking" | "talking" | "happy";
/** Mouth shapes: closed, a little open, wide, round, teeth. */
export type Mouth = 0 | 1 | 2 | 3 | 4;
const MOUTH: Record<Mouth, JSX.Element> = {
  0: <path d="M103 151q17 13 34 0" fill="none" stroke="#7A2F2B" strokeWidth="3.4" strokeLinecap="round" />,
  1: <path d="M105 150q15 3 30 0q-3 13-15 13t-15-13z" fill="#6B2230" />,
  2: (
    <g>
      <path d="M101 148q19 4 38 0q-2 23-19 23t-19-23z" fill="#6B2230" />
      <path d="M105 149.500q15 3 30 0l-1 5q-14 2.500-28 0z" fill="#FFF8F0" />
      <path d="M110 165q10-7 20 0q-4 6-10 6t-10-6z" fill="#E8727A" />
    </g>
  ),
  3: <ellipse cx="120" cy="157" rx="8.500" ry="10" fill="#6B2230" />,
  4: (
    <g>
      <path d="M102 149q18 4 36 0q-3 13-18 13t-18-13z" fill="#6B2230" />
      <path d="M105 150.500q15 3 30 0l-2 6q-13 2-26 0z" fill="#FFF8F0" />
    </g>
  ),
};

function Eye({ x }: { x: number }) {
  return (
    <g className="tudu__eye" style={{ transformOrigin: `${x}px 120px` }}>
      <ellipse cx={x} cy="120" rx="14" ry="16.500" fill="#FFFDF8" />
      <g className="tudu__iris">
        <circle cx={x} cy="121.500" r="10.800" fill="url(#td-iris)" />
        <circle cx={x} cy="121.500" r="5.400" fill="#1B1210" />
        <circle cx={x + 3.6} cy="116.500" r="3.700" fill="#fff" />
        <circle cx={x - 3.4} cy="126" r="1.700" fill="#fff" opacity=".75" />
      </g>
      <path d={`M${x - 15} 116q15-16 30 0`} fill="none" stroke="#2A1A16" strokeWidth="4" strokeLinecap="round" />
    </g>
  );
}

/** `follow`: the eyes follow the pointer. Costs nothing while it is still. */
export const Tudu = memo(function Tudu({ mood = "idle", mouth, size = 160, follow = false, wave = false, still = false }: { mood?: Mood; mouth?: Mouth; size?: number; follow?: boolean; wave?: boolean; /** Only blinks now and then: for the button that sits on every page. */ still?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!follow || !el || !window.matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const b = el.getBoundingClientRect();
        const [dx, dy] = [e.clientX - (b.left + b.width / 2), e.clientY - (b.top + b.height * 0.45)];
        const far = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, far / 220);
        el.style.setProperty("--gx", ((dx / far) * k).toFixed(2));
        el.style.setProperty("--gy", ((dy / far) * k).toFixed(2));
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, [follow]);
  useEffect(() => {
    const el = ref.current;
    if (!still || !el) return;
    const t = window.setInterval(() => {
      el.classList.add("is-blink");
      window.setTimeout(() => el.classList.remove("is-blink"), 260);
    }, 6_000);
    return () => window.clearInterval(t);
  }, [still]);
  const say: Mouth = mouth ?? (mood === "happy" ? 2 : mood === "thinking" ? 3 : 0);
  return (
    <svg ref={ref} className={`tudu is-${mood} ${wave ? "is-waving" : ""} ${still ? "is-still" : ""}`} width={size} height={size} viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <radialGradient id="td-skin" cx=".42" cy=".36" r=".75">
          <stop offset="0" stopColor="#F2BE93" />
          <stop offset=".62" stopColor="#DE9C6E" />
          <stop offset="1" stopColor="#B9744C" />
        </radialGradient>
        <linearGradient id="td-hair" x1=".2" y1="0" x2=".8" y2="1">
          <stop offset="0" stopColor="#4B3A52" />
          <stop offset=".5" stopColor="#2A2033" />
          <stop offset="1" stopColor="#17121F" />
        </linearGradient>
        <radialGradient id="td-iris" cx=".5" cy=".7" r=".7">
          <stop offset="0" stopColor="#B87333" />
          <stop offset="1" stopColor="#4A2410" />
        </radialGradient>
        <linearGradient id="td-hood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2F8F88" />
          <stop offset="1" stopColor="#134E52" />
        </linearGradient>
        <radialGradient id="td-gold" cx=".35" cy=".3" r=".9">
          <stop offset="0" stopColor="#FFE0A0" />
          <stop offset=".5" stopColor="#F5B841" />
          <stop offset="1" stopColor="#B87A14" />
        </radialGradient>
        <radialGradient id="td-halo" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#F5B841" stopOpacity=".34" />
          <stop offset="1" stopColor="#F5B841" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="tudu__halo" cx="120" cy="122" r="116" fill="url(#td-halo)" />
      <g className="tudu__body">
        {/* shoulders and hood */}
        <path d="M36 240q2-42 44-50h80q42 8 44 50z" fill="url(#td-hood)" />
        <path d="M74 194q46 34 92 0l8 12q-54 38-108 0z" fill="#0E3C40" />
        <path d="M80 190q40 26 80 0l4 9q-44 28-88 0z" fill="#3BA69D" />
        <path d="M103 208v20M137 208v20" stroke="#F5B841" strokeWidth="3.600" strokeLinecap="round" />
        <circle cx="113" cy="232" r="3.400" fill="#F5B841" opacity=".8" />
        <circle cx="124" cy="226" r="6" fill="#F5B841" />
        <path d="M104 172h32v20q-16 12-32 0z" fill="#C98456" />
      </g>
      <g className="tudu__head">
        {/* hair behind the head */}
        <path d="M46 116q-6-68 74-74q80 6 74 74q-2 26-14 40H60q-12-14-14-40z" fill="url(#td-hair)" />
        {/* face */}
        <path d="M58 112q0-50 62-50t62 50q0 66-62 72q-62-6-62-72z" fill="url(#td-skin)" />
        <ellipse cx="80" cy="146" rx="12" ry="7.500" fill="#EE7F66" opacity=".38" />
        <ellipse cx="160" cy="146" rx="12" ry="7.500" fill="#EE7F66" opacity=".38" />
        <Eye x={93} />
        <Eye x={147} />
        <g className="tudu__brows" fill="none" stroke="#2A1A20" strokeWidth="5" strokeLinecap="round">
          <path className="tudu__brow-l" d="M79 97q12-8 26-3" />
          <path className="tudu__brow-r" d="M135 94q14-5 26 3" />
        </g>
        <path d="M116 137q4 4.500 9 .500" fill="none" stroke="#A8623C" strokeWidth="3" strokeLinecap="round" />
        <g className="tudu__mouth">{MOUTH[say]}</g>
        {/* fringe swept to one side */}
        <path d="M52 108q-6-58 64-66q66-4 74 62q-10-18-26-26q4 10 2 14q-22-22-52-20q8 6 8 10q-34-6-52 8q-12 8-18 18z" fill="url(#td-hair)" />
        <path d="M112 44q4-18 22-20q-8 8-6 18z" fill="#2A2033" />
        <path d="M78 64q20-16 50-13" fill="none" stroke="#7A6485" strokeWidth="4" strokeLinecap="round" opacity=".55" />
        {/* headphones: the two beats of the logo */}
        <path d="M48 116q-6-84 72-84t72 84" fill="none" stroke="#3A4252" strokeWidth="10" strokeLinecap="round" />
        <path d="M52 92q8-54 68-55" fill="none" stroke="#7C879C" strokeWidth="3" strokeLinecap="round" />
        <rect x="35" y="101" width="25" height="42" rx="12" fill="#3A4252" />
        <rect x="180" y="101" width="25" height="42" rx="12" fill="#3A4252" />
        <circle className="tudu__beat" cx="47" cy="122" r="8.500" fill="url(#td-gold)" />
        <circle className="tudu__beat" cx="193" cy="122" r="8.500" fill="url(#td-gold)" />
      </g>
      {wave && (
        <g className="tudu__hand">
          <path d="M196 236q-4-22 4-38l20 6q-2 18-2 32z" fill="url(#td-hood)" />
          <path d="M197 198q-3-14 1-22q2-4 5-2l1-9q1-5 5-4q3 1 3 5q2-4 5-3q4 1 3 6q3-1 4 2q2 4 0 10q-2 12-6 19z" fill="url(#td-skin)" />
        </g>
      )}
      {mood === "thinking" && (
        <g className="tudu__dots" fill="#F5B841">
          <circle cx="206" cy="66" r="4" />
          <circle cx="218" cy="50" r="5.500" />
          <circle cx="222" cy="28" r="7.500" />
        </g>
      )}
    </svg>
  );
});
