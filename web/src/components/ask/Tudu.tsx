// The Tudumm character: full body, tousled hair, a live chart glowing over one hand. Drawn here in code, so it stays sharp at any size and every part can move.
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

/** How much of the character shows: all of it, down to the waist with the chart, or the face. */
type View = "full" | "half" | "head";
const BOX: Record<View, [number, number, number, number]> = { full: [-88, 0, 344, 344], half: [-88, 0, 312, 236], head: [14, 0, 212, 212] };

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
export const Tudu = memo(function Tudu({ mood = "idle", mouth, size = 160, view = "full", follow = false, wave = false, still = false }: { mood?: Mood; mouth?: Mouth; /** Width. */ size?: number; view?: View; follow?: boolean; wave?: boolean; /** Only blinks now and then: for the button that sits on every page. */ still?: boolean }) {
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
  const say: Mouth = mouth ?? (mood === "happy" ? 2 : wave ? 4 : mood === "thinking" ? 3 : 0);
  const box = BOX[view];
  return (
    <svg ref={ref} className={`tudu tudu--${view} is-${mood} ${wave ? "is-waving" : ""} ${still ? "is-still" : ""}`} width={size} height={Math.round((size * box[3]) / box[2])} viewBox={box.join(" ")} aria-hidden="true">
      <defs>
        <radialGradient id="td-skin" cx=".42" cy=".36" r=".75">
          <stop offset="0" stopColor="#F2BE93" />
          <stop offset=".62" stopColor="#DE9C6E" />
          <stop offset="1" stopColor="#B9744C" />
        </radialGradient>
        <linearGradient id="td-hair" x1=".2" y1="0" x2=".8" y2="1">
          <stop offset="0" stopColor="#6B4A3C" />
          <stop offset=".5" stopColor="#35221E" />
          <stop offset="1" stopColor="#1A1010" />
        </linearGradient>
        <radialGradient id="td-iris" cx=".5" cy=".7" r=".7">
          <stop offset="0" stopColor="#B87333" />
          <stop offset="1" stopColor="#4A2410" />
        </radialGradient>
        <linearGradient id="td-jean" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3B4D73" />
          <stop offset="1" stopColor="#1B2540" />
        </linearGradient>
        <linearGradient id="td-shoe" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#C9CFDA" />
        </linearGradient>
        <radialGradient id="td-glow" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#F5B841" stopOpacity=".5" />
          <stop offset=".55" stopColor="#4A9BE8" stopOpacity=".2" />
          <stop offset="1" stopColor="#4A9BE8" stopOpacity="0" />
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
      <ellipse cx="120" cy="334" rx="74" ry="8" fill="#000" opacity=".38" />
      <g className="tudu__body">
        {/* legs and shoes */}
        <path d="M76 254h43l-2 62H82z" fill="url(#td-jean)" />
        <path d="M121 254h43l-6 62h-35z" fill="url(#td-jean)" />
        <path d="M120 262v20" stroke="#0F1726" strokeWidth="2.500" strokeLinecap="round" />
        {[0, 1].map((i) => (
          <g key={i} transform={i ? "translate(240 0) scale(-1 1)" : undefined}>
            <path d="M80 306h38v22q0 4-5 4H66q-7 0-6-8q2-9 14-11z" fill="url(#td-shoe)" />
            <path d="M60 326h58v3q0 5-5 5H66q-6 0-6-8z" fill="#F5B841" />
            <path d="M84 312l9 6M91 309l9 6" stroke="#2F8F88" strokeWidth="2.600" strokeLinecap="round" />
          </g>
        ))}
        {/* the arm that holds the chart up */}
        <path d="M84 194Q58 220 14 214q-8 12 0 24q50 10 84-12z" fill="url(#td-hood)" />
        <path d="M18 212q-9 13-1 27" fill="none" stroke="#3BA69D" strokeWidth="6" strokeLinecap="round" />
        <path d="M14 217q-10-3-17-9q-6-9-12-6q-3 2 1 8l-12-3q-5-1-5 3q0 3 5 4q-6 1-5 5q1 3 6 3q-3 2-1 5q2 3 7 3q11 5 32 4z" fill="url(#td-skin)" />
        {/* the other arm */}
        <g className="tudu__arm">
          <path d="M156 194q34 10 40 60q-10 7-22 5q-4-26-22-36z" fill="url(#td-hood)" />
          <path d="M174 257q11 3 22-4" fill="none" stroke="#3BA69D" strokeWidth="6" strokeLinecap="round" />
          <path d="M176 260q9 2 18-3q7 9 3 20q-2 6-7 6q-3 4-7 1q-5 1-6-5q-5-3-3-9z" fill="url(#td-skin)" />
        </g>
        {/* hoodie */}
        <path d="M78 190q-12 22-12 72q54 16 108 0q0-50-12-72q-42 18-84 0z" fill="url(#td-hood)" />
        <path d="M66 256q54 16 108 0v9q-54 16-108 0z" fill="#0E3C40" />
        <path d="M92 232h56l8 22q-36 9-72 0z" fill="#0E3C40" opacity=".55" />
        <path d="M104 172h32v22q-16 12-32 0z" fill="#B9744C" />
        <path d="M76 188q44 34 88 0l6 13q-50 34-100 0z" fill="#3BA69D" />
        <path d="M84 194q36 22 72 0" fill="none" stroke="#0E3C40" strokeWidth="3" strokeLinecap="round" />
        <path d="M106 211v17M134 211v17" stroke="#F5B841" strokeWidth="3.600" strokeLinecap="round" />
        <circle cx="115" cy="243" r="3.400" fill="#F5B841" opacity=".85" />
        <circle cx="126" cy="238" r="6" fill="#F5B841" />
      </g>
      {/* the chart over the hand: some days up, some down */}
      <g className="tudu__chart">
        <circle cx="-22" cy="146" r="62" fill="url(#td-glow)" />
        <ellipse cx="-16" cy="196" rx="24" ry="5" fill="#FFE0A0" opacity=".22" />
        {([[-58, 158, 22, 1], [-41, 142, 26, 1], [-24, 148, 20, 0], [-7, 124, 32, 1], [10, 118, 22, 0]] as const).map(([x, y, h, up], i) => (
          <g key={x} className="tudu__candle" style={{ animationDelay: `${i * 0.22}s` }} fill={up ? "#3DD68C" : "#FF7A6B"} stroke={up ? "#3DD68C" : "#FF7A6B"}>
            <path d={`M${x} ${y - 9}v${h + 18}`} strokeWidth="2" strokeLinecap="round" />
            <rect x={x - 5} y={y} width="10" height={h} rx="2.500" stroke="none" />
          </g>
        ))}
        <path className="tudu__line" d="M-66 176Q-46 158-34 152T-8 126T20 106" fill="none" stroke="#FFD677" strokeWidth="3.400" strokeLinecap="round" />
        <circle cx="20" cy="106" r="4.600" fill="#FFF3D0" />
        {([[-68, 122, 7, "#FFE0A0"], [-30, 100, 9, "#8FD3FF"], [30, 142, 6, "#FFE0A0"], [-76, 186, 5, "#8FD3FF"], [2, 88, 5, "#FFE0A0"], [26, 178, 5, "#8FD3FF"]] as const).map(([x, y, r, c], i) => (
          <path key={i} className="tudu__spark" style={{ animationDelay: `${i * 0.37}s` }} fill={c} d={`M${x} ${y - r}q${r * 0.14} ${r * 0.86} ${r} ${r}q${-r * 0.86} ${r * 0.14} ${-r} ${r}q${-r * 0.14} ${-r * 0.86} ${-r} ${-r}q${r * 0.86} ${-r * 0.14} ${r} ${-r}z`} />
        ))}
      </g>
      <g className="tudu__head">
        {/* hair behind the head */}
<path d="M58 150Q38 142 40 116Q30 118 22 110Q36 106 38 88Q26 86 20 74Q36 76 46 58Q40 46 46 32Q54 44 70 36Q76 18 94 10Q92 22 104 22Q118 4 142 6Q134 12 140 20Q160 12 178 24Q172 30 182 40Q200 42 208 58Q198 58 200 74Q214 84 216 100Q206 96 202 108Q202 140 182 150z" fill="url(#td-hair)" />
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
        {/* tousled fringe */}
        <path d="M62 106Q92 78 178 104L180 92Q120 62 62 92z" fill="#8A4A2C" opacity=".22" />
        <path d="M50 118Q40 60 86 42Q150 26 182 60Q198 84 190 120Q187 104 177 94Q177 102 173 109Q167 95 152 86Q154 94 152 101Q139 93 130 78Q128 90 122 99Q113 91 110 80Q106 92 96 102Q94 92 96 83Q88 96 76 105Q75 96 80 86Q62 96 50 118z" fill="url(#td-hair)" />
        <path d="M72 78Q92 58 118 57M88 84Q104 68 128 67M140 62Q162 68 174 84" fill="none" stroke="#A87F68" strokeWidth="2.800" strokeLinecap="round" opacity=".5" />
        {/* headphones: the two beats of the logo */}
        <path d="M48 116q-6-84 72-84t72 84" fill="none" stroke="#3A4252" strokeWidth="8" strokeLinecap="round" />
        <path d="M52 92q8-54 68-55" fill="none" stroke="#7C879C" strokeWidth="3" strokeLinecap="round" />
        <path d="M72 48Q76 28 99 22Q93 32 101 42zM98 42Q102 14 133 2Q125 15 131 24Q144 14 160 17Q149 27 154 42z" fill="url(#td-hair)" />
        <path d="M110 32Q114 18 124 11M136 32Q142 25 150 22M82 40Q85 32 92 28" fill="none" stroke="#A87F68" strokeWidth="2.400" strokeLinecap="round" opacity=".55" />
        <rect x="35" y="101" width="25" height="42" rx="12" fill="#3A4252" />
        <rect x="180" y="101" width="25" height="42" rx="12" fill="#3A4252" />
        <circle className="tudu__beat" cx="47" cy="122" r="8.500" fill="url(#td-gold)" />
        <circle className="tudu__beat" cx="193" cy="122" r="8.500" fill="url(#td-gold)" />
      </g>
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
