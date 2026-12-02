import { fetchChatGptUsage } from "./chatgpt.js";
import { fetchUsageReport, formatUsd } from "./usage.js";

/**
 * The sidebar renders next to the daemon, so it reuses the same credential
 * resolution and 30-day report as the Usage view. A missing login or an
 * unavailable organization hides the row instead of surfacing an error in
 * every sidebar.
 */
export async function readSidebarUsage() {
  const report = await fetchUsageReport();
  if (report.status !== "available") return { status: "hidden" as const };

  const remaining = report.balances?.find((balance) => balance.id === "credit-balance")?.remaining;
  const spend = report.details?.find((detail) => detail.id === "spend");
  return {
    status: "available" as const,
    balance: typeof remaining === "number" ? formatUsd(remaining) : null,
    spend: spend?.value ?? null,
    details: (report.details ?? []).map((detail) => ({
      label: detail.label,
      value: detail.value,
    })),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * ChatGPT's row follows the same rule as Sail: an unavailable report is hidden
 * rather than turned into a permanent error in the footer.
 */
export async function readChatGptSidebarUsage() {
  const report = await fetchChatGptUsage();
  if (report.status !== "available" || !report.windows || report.windows.length === 0) {
    return { status: "hidden" as const };
  }

  return {
    status: "available" as const,
    planLabel: report.planLabel ?? null,
    windows: report.windows.map((window) => ({
      id: window.id,
      label: window.label,
      shortLabel: window.shortLabel ?? null,
      usedPct: window.usedPct ?? null,
      resetsAt: window.resetsAt ?? null,
      tone: window.tone,
    })),
    details: (report.details ?? []).map((detail) => ({
      label: detail.label,
      value: detail.value,
    })),
    updatedAt: new Date().toISOString(),
  };
}
