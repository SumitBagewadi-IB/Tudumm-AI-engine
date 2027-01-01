// Where this browser first came from: kept once, so a later sign-up is credited to the first visit.
import { storage } from "../engine/profile";

export interface Source {
  source: string;
  campaign?: string;
}
const KEY = "tudumm.src.v1";
const HOSTS: [RegExp, string][] = [
  [/(^|\.)google\./, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)(t\.me|telegram\.org)$/, "telegram"],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
  [/(^|\.)(facebook\.com|fb\.me)$/, "facebook"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)(chatgpt\.com|openai\.com|claude\.ai|perplexity\.ai|gemini\.google\.com)$/, "ai-assistant"],
];
/** Same shape the server accepts. */
export const slug = (x: string | null): string =>
  (x ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 40);

export function readSource(href: string, referrer: string): Source {
  const u = new URL(href);
  const campaign = slug(u.searchParams.get("utm_campaign")) || undefined;
  const named = slug(u.searchParams.get("utm_source"));
  if (named) return { source: named, campaign };
  if (u.searchParams.has("shared")) return { source: "shared-link", campaign };
  let host = "";
  let path = "";
  try {
    if (referrer) ({ hostname: host, pathname: path } = new URL(referrer));
    host = host.replace(/^www\./, "");
  } catch {
    /* unreadable referrer */
  }
  // the pages written on the server count nothing themselves: a visit that began on one is credited to it here
  const ours = host === u.hostname.replace(/^www\./, "") && /^\/(stocks|lists|sectors|market|learn|hi)(\/|$)/.exec(path)?.[1];
  if (ours) return { source: `page-${ours}`, campaign };
  if (!host || host === u.hostname.replace(/^www\./, "")) return { source: "direct", campaign };
  // more exact names first, so Gemini isn't counted as Google search
  const hit = [...HOSTS].reverse().find(([re]) => re.test(host));
  return { source: hit?.[1] ?? (slug(host) || "direct"), campaign };
}

const SHAPE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
function stored(): Source | null {
  try {
    const s = JSON.parse(storage.get(KEY) ?? "null") as Source | null;
    return s && SHAPE.test(s.source) ? s : null;
  } catch {
    return null;
  }
}
let first: Source | null = typeof window === "undefined" ? null : stored();
export function firstSource(): Source {
  if (!first) {
    first = readSource(window.location.href, document.referrer);
    storage.set(KEY, JSON.stringify(first));
  }
  return first;
}
