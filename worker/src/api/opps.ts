// The opportunity shortlist for users: the counts, the measured record and a few stocks for everyone,
// the full list for the Pro plan (id elite).
import { json } from "../lib/edge";
import { effectivePlan, planRank } from "../lib/plans";
import { oppsView } from "../market/opps";
import { d1Db } from "../market/store";
import type { Ctx, RouteDef } from "./context";

async function list(c: Ctx): Promise<Response> {
  const full = !!c.user && planRank(effectivePlan(c.user.plan, c.user.plan_expires_at)) >= planRank("elite");
  return json({ access: full, ...(await oppsView(d1Db(c.env.DB), full)) });
}

export const oppRoutes: RouteDef[] = [{ method: "GET", path: "/api/v1/opportunities", auth: "optional", handler: list }];
