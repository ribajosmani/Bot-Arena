import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { NOT_ADMIN_ERR_MSG } from "@shared/const";
import { DRILL_SCENARIOS } from "../../shared/defense";
import { publicProcedure, router } from "../_core/trpc";
import { runDrill } from "./drill";
import { getDefenseEngine } from "./engine";
import { buildReport } from "./report";
import { isDefenseOperator } from "./socket";

/**
 * Attack telemetry and defense controls are operator-only in production.
 * In development they are open so the console works without OAuth set up.
 */
const operatorProcedure = publicProcedure.use(({ ctx, next }) => {
  if (!isDefenseOperator(ctx.user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
  }
  return next();
});

export const defenseRouter = router({
  snapshot: operatorProcedure.query(() => getDefenseEngine().snapshot()),

  events: operatorProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).optional())
    .query(({ input }) => getDefenseEngine().recentEvents(input?.limit ?? 100)),

  report: operatorProcedure.query(() => {
    const engine = getDefenseEngine();
    return { markdown: buildReport(engine.snapshot(), engine.recentEvents(500)) };
  }),

  setMode: operatorProcedure
    .input(z.object({ mode: z.enum(["active", "monitor"]) }))
    .mutation(({ input }) => {
      const engine = getDefenseEngine();
      engine.setMode(input.mode);
      return { mode: engine.mode };
    }),

  unban: operatorProcedure
    .input(z.object({ ip: z.string().min(1).max(64) }))
    .mutation(({ input }) => ({ removed: getDefenseEngine().unban(input.ip) })),

  drill: operatorProcedure
    .input(z.object({ scenario: z.enum(DRILL_SCENARIOS) }))
    .mutation(({ input }) => runDrill(getDefenseEngine(), input.scenario)),
});
