import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Compact snapshot for the sidebar row. The full Usage view keeps its own
 * report; this only carries what fits beside the Sail mark.
 */
export const sailSidebarUsage = defineRpc({
  name: "sail-usage.sidebar",
  input: z.object({}).strict(),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("hidden") }),
    z.object({
      status: z.literal("available"),
      balance: z.string().nullable(),
      spend: z.string().nullable(),
      details: z.array(z.object({ label: z.string(), value: z.string() })),
      updatedAt: z.string(),
    }),
  ]),
});
