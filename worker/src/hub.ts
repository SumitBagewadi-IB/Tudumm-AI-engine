// The live connection: one open socket per visitor. The feed's prices are written once and sent to everybody
// from here. Outgoing messages are free on Cloudflare, while every page asking every 5 seconds used up the
// daily request allowance after about 125 visitor-hours.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { ipHash } from "./lib/http";
import { sendPushes, type PushJob, type PushResult } from "./lib/push";
import { lateCopy, PUSHED_CHAINS, type HubMessage } from "./market/push";

/** Below Cloudflare's 32,768 per object. Anyone over it gets prices the ordinary way. */
const MAX_SOCKETS = 30_000;
/** From one address. Generous, because a mobile network puts many people behind one. */
const MAX_PER_ADDRESS = 60;
/** A page says something only when its chart changes. */
const MAX_MESSAGES = 20;
const MESSAGE_WINDOW_MS = 10_000;
/** A new visitor is sent the latest message at once if it is this recent. */
const WELCOME_MS = 15_000;

export class PriceHub extends DurableObject<Env> {
  /** In memory only: after a pause the next push fills it again. */
  private last = new Map<string, { ms: number; text: string }>();

  private said = new WeakMap<WebSocket, { from: number; n: number }>();

  override async fetch(request: Request): Promise<Response> {
    const who = request.headers.get("x-visitor") ?? "unknown";
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("busy", { status: 503 });
    if (this.ctx.getWebSockets(who).length >= MAX_PER_ADDRESS) return new Response("too many connections", { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [who]);
    for (const [key, m] of this.last) if (!key.startsWith("d:") && Date.now() - m.ms < WELCOME_MS) this.send(server, lateCopy(m.text, Date.now() - m.ms));
    return new Response(null, { status: 101, webSocket: client });
  }

  publish(msgs: HubMessage[]): void {
    const sockets = this.ctx.getWebSockets();
    for (const m of msgs) {
      const text = JSON.stringify(m);
      const chain = m.t === "d" ? m.symbol : null;
      if (m.t !== "calls") this.last.set(m.t === "s" ? `s:${m.kind}` : chain ? `d:${chain}` : "p", { ms: Date.now(), text });
      for (const ws of sockets) if (!chain || ws.deserializeAttachment() === chain) this.send(ws, text);
    }
  }

  /** A few notifications. Each call has its own processing time, which the run that asked for them does not. */
  sendPushes(jobs: PushJob[]): Promise<PushResult[]> {
    return sendPushes(this.env, jobs);
  }

  /** The only thing a visitor can say: which index's option prices are on screen ("" for none). */
  override webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): void {
    const now = Date.now();
    const s = this.said.get(ws);
    if (!s || now - s.from > MESSAGE_WINDOW_MS) this.said.set(ws, { from: now, n: 1 });
    else if (++s.n > MAX_MESSAGES) return ws.close(1008, "too many messages");
    const chain = PUSHED_CHAINS.find((x) => x === msg) ?? "";
    if (typeof msg !== "string" || (msg !== "" && !chain)) return ws.close(1008, "unexpected message");
    ws.serializeAttachment(chain);
    const m = this.last.get(`d:${chain}`);
    if (chain && m && Date.now() - m.ms < WELCOME_MS) this.send(ws, lateCopy(m.text, Date.now() - m.ms));
  }

  override webSocketClose(ws: WebSocket): void {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }

  private send(ws: WebSocket, text: string): void {
    try {
      ws.send(text);
    } catch {
      /* closing: the browser reconnects */
    }
  }
}

/** GET /api/v1/live, from our own pages only. */
export async function openLive(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("websocket only", { status: 426, headers: { upgrade: "websocket" } });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("forbidden", { status: 403 });
  if (!env.HUB) return new Response("unavailable", { status: 503 });
  try {
    const headers = new Headers(request.headers);
    headers.set("x-visitor", (await ipHash(env, request)).slice(0, 32));
    return await env.HUB.get(env.HUB.idFromName("all")).fetch(new Request(request, { headers }));
  } catch {
    return new Response("unavailable", { status: 503 });
  }
}
