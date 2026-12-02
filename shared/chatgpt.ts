import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const windowSchema = z.object({
  id: z.string(),
  label: z.string(),
  shortLabel: z.string().nullable(),
  usedPct: z.number().nullable(),
  resetsAt: z.string().nullable(),
  tone: z.enum(["default", "ok", "warning", "danger"]).optional(),
});

/**
 * Compact snapshot for the ChatGPT sidebar row, reusing the same Codex login
 * and report as the native Usage view.
 */
export const chatGptSidebarUsage = defineRpc({
  name: "chatgpt-usage.sidebar",
  input: z.object({}).strict(),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("hidden") }),
    z.object({
      status: z.literal("available"),
      planLabel: z.string().nullable(),
      windows: z.array(windowSchema),
      details: z.array(z.object({ label: z.string(), value: z.string() })),
      updatedAt: z.string(),
    }),
  ]),
});
