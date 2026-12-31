// Tudumm Worker entry. OWNED BY THE ORCHESTRATOR — keep the dispatch contract stable:
//   /api/v1/market/*        -> market/routes.ts  handleMarket()   (data + engine agent)
//   /api/internal/ingest*   -> market/routes.ts  handleMarket()   (data + engine agent)
//   /api/v1/live            -> hub.ts            openLive()       (one open connection per visitor)
//   /api/*                  -> api/router.ts     handleApi()      (backend-core agent)
//   everything else         -> static assets (SPA), with security headers + optional UAT gate
//   scheduled (cron)        -> cron.ts           runScheduled()   (data + engine agent)
import type { Env } from "./env";
import { handleApi } from "./api/router";
import { handleMarket } from "./market/routes";
import { runScheduled } from "./cron";
import { invite } from "./api/referrals";
import { secure, uatGate, json } from "./lib/edge";
import { isPreviewBot, pageOf, previewFor, robots, sitemap, withPreview } from "./lib/preview";
import { d1Db } from "./market/store";
import { openLive } from "./hub";

export { PriceHub } from "./hub";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Canonical origin: https://tudumm.in (http -> https, www -> apex). Keeps __Host- cookies
    // on one host. workers.dev and localhost are left alone.
    if (url.hostname === "tudumm.in" || url.hostname === "www.tudumm.in") {
      if (url.protocol === "http:" || url.hostname === "www.tudumm.in") {
        url.protocol = "https:";
        url.hostname = "tudumm.in";
        return secure(Response.redirect(url.toString(), 301), pathname);
      }
    }

    if (pathname === "/__tudumm/ext-status") {
      return secure(json({ preview: true, path: "/extension/preview.html" }, { "cache-control": "no-store" }), pathname);
    }

    if (pathname.startsWith("/api/v1/market/") || pathname.startsWith("/api/internal/ingest")) {
      const res = await handleMarket(request, env, ctx);
      return secure(res ?? json({ error: "not_found" }, {}, 404), pathname);
    }

    if (pathname === "/api/v1/live") return openLive(request, env); // not wrapped: that would drop the socket

    if (pathname.startsWith("/api/")) {
      return secure(await handleApi(request, env, ctx), pathname);
    }

    if (pathname.startsWith("/r/")) return secure(await invite(env, pathname), pathname);
    if (pathname === "/sitemap.xml") return secure(sitemap(url.origin), pathname);
    if (pathname === "/robots.txt") return secure(robots(url.origin), pathname);

    const blocked = await uatGate(request, env, pathname);
    if (blocked) return secure(blocked, pathname);

    const page = await env.ASSETS.fetch(request);
    if (page.status !== 200 || !(page.headers.get("content-type") ?? "").includes("text/html") || pathname.startsWith("/extension/")) return secure(page, pathname);
    let v = pageOf(url);
    if (v && isPreviewBot(request.headers.get("user-agent"))) v = await previewFor(d1Db(env.DB), url).catch(() => v);
    if (v) return secure(withPreview(page, v, url.origin), pathname);
    const hidden = secure(page, pathname);
    hidden.headers.set("X-Robots-Tag", "noindex");
    return hidden;
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(event, env, ctx));
  },
} satisfies ExportedHandler<Env>;
