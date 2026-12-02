import {
  balanceToneFromRemaining,
  unavailable,
  type UsageAccount,
  type UsageDetail,
  type UsageReport,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";
import { resolveCredential, type CredentialOptions } from "./credentials.js";
import { sailUsageInput } from "../shared/input.js";

export const SUMMARY_PATH = "/v2/usage/summary?range=30d";
export const SAIL_USAGE_SOURCE_ID = "sail-research";
export const SAIL_ACCOUNT_KEY = "sail-research";

const count = z.number().finite();

const summarySchema = z.object({
  available: z.boolean().optional(),
  empty: z.boolean().optional(),
  has_metronome_customer: z.boolean().optional(),
  range: z.string().optional(),
  effective_range: z.string().optional(),
  balance: count.nullish(),
  balance_unavailable: z.boolean().optional(),
  period_spend: count.nullish(),
  product_spend: z
    .object({ inference: count.optional(), sailboxes: count.optional() })
    .nullish(),
  tokens: z
    .object({
      total: count.optional(),
      input: count.optional(),
      output: count.optional(),
      cached: count.optional(),
    })
    .nullish(),
});

type Summary = z.infer<typeof summarySchema>;

export interface UsageDependencies extends CredentialOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const RANGE_LABELS: Record<string, string> = {
  "1h": "last hour",
  "6h": "last 6 hours",
  "24h": "last 24 hours",
  "7d": "last 7 days",
  "30d": "last 30 days",
  period: "current billing period",
};

export function rangeLabel(range: string): string {
  return RANGE_LABELS[range] ?? `range ${range}`;
}

export function formatUsd(dollars: number): string {
  const sign = dollars < 0 ? "-" : "";
  const amount = Math.abs(dollars).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${amount}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function centsToUsd(cents: number): number {
  return cents / 100;
}

/**
 * React Native's globals narrow AbortSignal, but this server code runs on Node,
 * which always provides timeout(). This named cast marks that runtime guarantee.
 */
const AbortSignalWithTimeout = AbortSignal as unknown as {
  timeout(ms: number): AbortSignal;
};

function timeoutSignal(milliseconds: number): AbortSignal {
  return AbortSignalWithTimeout.timeout(milliseconds);
}

function productSpendTotal(summary: Summary): number | null {
  const inference = summary.product_spend?.inference;
  const sailboxes = summary.product_spend?.sailboxes;
  if (typeof inference !== "number" && typeof sailboxes !== "number") return null;
  return (inference ?? 0) + (sailboxes ?? 0);
}

/**
 * Maps Sail's usage summary to Paseo's report shape. All amounts in the API are
 * fractional cents; Paseo renders USD balances, so conversion happens here.
 */
export function mapSummary(document: unknown): UsageReport {
  const parsed = summarySchema.safeParse(document);
  if (!parsed.success) {
    return {
      status: "error",
      error: "Sail Research returned an unexpected usage summary.",
    };
  }

  const summary = parsed.data;
  if (summary.available === false) {
    return unavailable({
      kind: "no_quota",
      detail: "Sail Research reports that usage is unavailable for this organization.",
    });
  }

  if (summary.has_metronome_customer === false) {
    return unavailable({
      kind: "no_quota",
      detail:
        "This Sail organization has no billing account, so credit balance and spend are unavailable.",
    });
  }

  const range = summary.effective_range ?? summary.range ?? "30d";
  const period = rangeLabel(range);
  const balances: NonNullable<Extract<UsageReport, { status: "available" }>["balances"]> = [];
  const details: UsageDetail[] = [];

  if (summary.balance_unavailable === true || typeof summary.balance !== "number") {
    details.push({ id: "balance", label: "Credit balance", value: "Unavailable" });
  } else {
    const remaining = centsToUsd(summary.balance);
    balances.push({
      id: "credit-balance",
      label: "Credit balance",
      remaining,
      unit: "usd",
      tone: balanceToneFromRemaining(remaining),
    });
  }

  const spendCents =
    typeof summary.period_spend === "number" ? summary.period_spend : productSpendTotal(summary);
  if (spendCents !== null) {
    details.push({
      id: "spend",
      label: `Spend, ${period}`,
      value: formatUsd(centsToUsd(spendCents)),
    });
  }

  if (typeof summary.product_spend?.inference === "number") {
    details.push({
      id: "inference-spend",
      label: "Inference spend",
      value: formatUsd(centsToUsd(summary.product_spend.inference)),
    });
  }

  if (typeof summary.product_spend?.sailboxes === "number") {
    details.push({
      id: "sailboxes-spend",
      label: "Sailbox spend",
      value: formatUsd(centsToUsd(summary.product_spend.sailboxes)),
    });
  }

  if (typeof summary.tokens?.total === "number") {
    details.push({
      id: "tokens",
      label: "Inference tokens",
      value: formatCount(summary.tokens.total),
    });
  }

  if (summary.empty === true) {
    details.push({
      id: "activity",
      label: "Activity",
      value: `No billed usage in the ${period}`,
    });
  }

  return { status: "available", windows: [], balances, details };
}

function reportForStatus(status: number): UsageReport {
  if (status === 401) return unavailable({ kind: "rejected", status });

  if (status === 402) {
    return {
      status: "error",
      error: "Sail Research disabled this API key because its credits are exhausted.",
    };
  }

  if (status === 403) {
    return {
      status: "error",
      error: "This Sail API key is not associated with an organization.",
    };
  }

  if (status === 429) {
    return {
      status: "error",
      error: "Sail Research rate limited the usage request. Try again shortly.",
    };
  }

  if (status >= 500) {
    return {
      status: "error",
      error: `Sail Research usage is temporarily unavailable (HTTP ${status}).`,
    };
  }

  return {
    status: "error",
    error: `Sail Research rejected the usage request (HTTP ${status}).`,
  };
}

export async function discoverAccounts(deps: UsageDependencies = {}): Promise<UsageAccount[]> {
  const credential = await resolveCredential(deps);
  if (credential.status === "missing") return [];
  return [
    {
      key: SAIL_ACCOUNT_KEY,
      label: "Sail Research",
      input: {},
    },
  ];
}

export async function fetchUsageReport(deps: UsageDependencies = {}): Promise<UsageReport> {
  const credential = await resolveCredential(deps);
  if (credential.status === "missing") {
    return unavailable({
      kind: "no_quota",
      detail: "No Sail Research credential found. Set SAIL_API_KEY or sign in with Sail.",
    });
  }
  if (credential.status !== "ok") {
    return unavailable({ kind: "no_quota", detail: credential.detail });
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;

  let response: Response;
  try {
    response = await fetchImpl(`${credential.apiOrigin}${SUMMARY_PATH}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credential.apiKey}`,
        Accept: "application/json",
      },
      redirect: "error",
      signal: timeoutSignal(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return {
      status: "error",
      error:
        name === "TimeoutError" || name === "AbortError"
          ? "Sail Research did not respond in time."
          : "Could not reach Sail Research.",
    };
  }

  if (!response.ok) return reportForStatus(response.status);

  let document: unknown;
  try {
    document = await response.json();
  } catch {
    return {
      status: "error",
      error: "Sail Research returned an unreadable usage summary.",
    };
  }

  return mapSummary(document);
}

export function createUsageHandlers(deps: UsageDependencies = {}) {
  return {
    discover: async (_scope: unknown): Promise<UsageAccount[]> => discoverAccounts(deps),
    fetch: async (value: unknown): Promise<UsageReport> => {
      sailUsageInput.parse(value);
      return fetchUsageReport(deps);
    },
  };
}
