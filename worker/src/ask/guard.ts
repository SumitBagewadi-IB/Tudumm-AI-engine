// Checks an AI answer before anyone sees it. A wrong number or a push to trade is replaced by the plain facts.
const digits = (s: string) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
const numbers = (s: string): string[] => [...digits(s).replace(/(\d),(?=\d)/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((m) => String(Number(m[0])));

/** Every number must be one we gave it or one the person typed. Counts up to three ("two sides") are words in digits. */
export function inventedNumbers(answer: string, given: string): string[] {
  const ok = new Set([...numbers(given), "1", "2", "3"]);
  return numbers(answer).filter((n) => !ok.has(n));
}

const NEGATED = /\b(can'?t|cannot|can not|don'?t|doesn'?t|won'?t|not|never|nobody|no one|no such|nothing|isn'?t|nahi|nahin|mat|na)\b|नहीं|मत|कोई नहीं/i;
const PUSHY = [
  /\b(you|aap|tum) (should|must|need to|ought to|can safely) (buy|sell|hold|exit|invest|book|add|wait|enter|short)\b/i,
  /\b(i'?d|i would|i recommend|i suggest|my advice|better to|best to|consider|try) (to )?(buy|buying|sell|selling|hold|holding|exit|exiting|invest|investing|shorting)\b/i,
  /\b(buy|sell|grab|accumulate|exit) (it |this |them |these )?(now|today|immediately|at once|on dips?)\b/i,
  /\b(good|great|right|perfect|best|safe) (time|price|moment|level|entry|point) (to|for)\b/i,
  /\b(sure.?shot|guaranteed?|risk.?free|can'?t lose|easy money|multibagger)\b/i,
  /\b(will|is going to|is set to|is likely to|should) (rise|fall|drop|go (up|down)|jump|rally|crash|double|hit|reach|recover|bounce|continue)\b/i,
  /\b(is|are|looks?|seems?) (more )?likely to (rise|fall|increase|drop|go|jump|continue)\b/i,
  /संभावना (बढ़|ज़्यादा|ज्यादा|अधिक)|(बढ़|गिर|चढ़) सकत[ाेी]/,
  /stop.?loss|\btarget\b|स्टॉप|टारगेट/i,
  /(kharid|khareed|bech)(na chahiye|na behtar| lo\b| do\b| dijiye| lijiye|ein\b|iye\b|o\b)/i,
  /(खरीद|ख़रीद|बेच)(ना चाहिए|ना बेहतर| लो| दो| लें| दें|ें|िए|ो)/,
  /(badhega|girega|upar jayega|niche jayega|double hoga)|(बढ़ेगा|गिरेगा|ऊपर जाएगा|नीचे जाएगा)/i,
];
/** A sentence that refuses ("I can't say it will double") is fine; one that advises or predicts isn't. */
export const pushes = (answer: string): boolean => /\byou (can'?t|cannot|won'?t) (lose|go wrong)\b/i.test(answer) || answer.split(/(?<=[.!?।])\s+/).some((s) => !NEGATED.test(s) && PUSHY.some((re) => re.test(s)));

export const clean = (s: string): string =>
  s
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/[*_#`]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

/** The answer if it is safe to show, otherwise null. `allowWords`: the person asked what a stop-loss or target is. */
export function checked(raw: string | null | undefined, given: string): string | null {
  const a = clean(raw ?? "");
  if (a.length < 12 || a.length > 900) return null;
  if (/\bFACTS\b|\bQUESTION\b|system prompt/i.test(a) || /https?:|www\./i.test(a)) return null;
  if (inventedNumbers(a, given).length || pushes(a)) return null;
  return a;
}
