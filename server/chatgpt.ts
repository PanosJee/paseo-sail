import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  toneFromUsedPct,
  unavailable,
  windowFromReportedDuration,
  windowFromUsedPct,
  type UsageDetail,
  type UsageReport,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";

export const CHATGPT_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

const count = z.number().finite();

const windowSchema = z
  .object({
    used_percent: count,
    limit_window_seconds: count.nullish(),
    reset_after_seconds: count.nullish(),
    reset_at: count.nullish(),
  })
  .nullish();

const usageSchema = z.object({
  plan_type: z.string().nullish(),
  rate_limit: z
    .object({
      allowed: z.boolean().optional(),
      limit_reached: z.boolean().optional(),
      primary_window: windowSchema,
      secondary_window: windowSchema,
    })
    .nullish(),
  model_usage: z
    .record(
      z.string(),
      z.object({
        available: z.boolean().optional(),
        available_at: z.string().nullish(),
        credits_would_enable: z.boolean().optional(),
      }),
    )
    .nullish(),
  credits: z
    .object({
      has_credits: z.boolean().optional(),
      unlimited: z.boolean().optional(),
      overage_limit_reached: z.boolean().optional(),
      balance: z.union([z.string(), z.number()]).nullish(),
      approx_local_messages: z.array(z.number()).nullish(),
      approx_cloud_messages: z.array(z.number()).nullish(),
    })
    .nullish(),
  spend_control: z
    .object({
      reached: z.boolean().optional(),
      individual_limit: z.union([z.string(), z.number()]).nullish(),
    })
    .nullish(),
  rate_limit_reset_credits: z
    .object({
      available_count: z.number().optional(),
      applicable_available_count: z.number().optional(),
    })
    .nullish(),
});

type UsageDocument = z.infer<typeof usageSchema>;
type ProviderWindow = NonNullable<NonNullable<UsageDocument["rate_limit"]>["primary_window"]>;

export interface ChatGptCredentialOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  readTextFile?: (path: string) => Promise<string | null>;
}

export type ChatGptCredential =
  | { status: "ok"; accessToken: string; accountId: string | null }
  | { status: "missing" }
  | { status: "invalid"; detail: string };

export interface ChatGptUsageDependencies extends ChatGptCredentialOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

const AbortSignalWithTimeout = AbortSignal as unknown as {
  timeout(ms: number): AbortSignal;
};

function timeoutSignal(milliseconds: number): AbortSignal {
  return AbortSignalWithTimeout.timeout(milliseconds);
}

export function codexHome(env: NodeJS.ProcessEnv, home: string): string {
  const configured = env.CODEX_HOME?.trim();
  if (!configured) return join(home, ".codex");
  if (configured === "~") return home;
  if (configured.startsWith("~/")) return join(home, configured.slice(2));
  return resolve(configured);
}

/**
 * The account id is a header for ChatGPT's backend. Prefer the value Codex
 * stores; fall back to the OAuth claim when an older login omits it.
 */
export function accountIdFromAccessToken(token: string): string | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      "https://api.openai.com/auth"?: { chatgpt_account_id?: unknown };
    };
    const accountId = claims["https://api.openai.com/auth"]?.chatgpt_account_id;
    return typeof accountId === "string" && accountId.trim() ? accountId : null;
  } catch {
    return null;
  }
}

/**
 * Reads Codex's ChatGPT OAuth login. API-key logins are deliberately refused:
 * the backend usage endpoint describes the ChatGPT plan, not an API key.
 */
export async function resolveChatGptCredential(
  options: ChatGptCredentialOptions = {},
): Promise<ChatGptCredential> {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const readTextFile = options.readTextFile ?? readTextFileOrNull;
  const authPath = join(codexHome(env, home), "auth.json");

  let raw: string | null;
  try {
    raw = await readTextFile(authPath);
  } catch {
    return { status: "invalid", detail: "The Codex login file could not be read." };
  }
  if (raw === null) return { status: "missing" };

  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return { status: "invalid", detail: "The Codex login file is not valid JSON." };
  }

  const parsed = z
    .object({
      auth_mode: z.string().optional(),
      tokens: z
        .object({
          access_token: z.string().optional(),
          account_id: z.string().nullish(),
        })
        .optional(),
    })
    .safeParse(document);
  if (!parsed.success) {
    return { status: "invalid", detail: "The Codex login file has an unexpected shape." };
  }

  if (parsed.data.auth_mode !== "chatgpt") {
    return {
      status: "invalid",
      detail: "Codex is not signed in with a ChatGPT account.",
    };
  }

  const accessToken = parsed.data.tokens?.access_token?.trim();
  if (!accessToken) {
    return { status: "invalid", detail: "The Codex login contains no ChatGPT access token." };
  }

  const storedAccountId = parsed.data.tokens?.account_id?.trim();
  return {
    status: "ok",
    accessToken,
    accountId: storedAccountId || accountIdFromAccessToken(accessToken),
  };
}

function resetIso(window: ProviderWindow | null | undefined, now: number): string | null {
  if (!window) return null;
  const resetAt = window.reset_at;
  if (typeof resetAt === "number" && Number.isFinite(resetAt) && resetAt > 0) {
    const date = new Date(resetAt * 1000);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const resetAfter = window.reset_after_seconds;
  if (typeof resetAfter === "number" && Number.isFinite(resetAfter) && resetAfter >= 0) {
    return new Date(now + resetAfter * 1000).toISOString();
  }
  return null;
}

function mapWindow(
  window: ProviderWindow | null | undefined,
  id: "primary" | "secondary",
  now: number,
): UsageWindow | null {
  if (!window) return null;
  const usedPct = window.used_percent;
  const durationSeconds = window.limit_window_seconds;
  const resetsAt = resetIso(window, now);
  const tone = toneFromUsedPct(usedPct);

  if (typeof durationSeconds === "number" && durationSeconds > 0) {
    return windowFromReportedDuration({
      durationSeconds,
      unknown: {
        id,
        label: id === "primary" ? "Primary window" : "Secondary window",
        shortLabel: "",
      },
      utilizationPct: usedPct,
      resetsAt,
      tone,
      summary: true,
    });
  }

  const label = id === "primary" ? "Primary window" : "Secondary window";
  return windowFromUsedPct({
    id,
    label,
    utilizationPct: usedPct,
    resetsAt,
    tone,
    summary: true,
  });
}

function planLabel(planType: string | null | undefined): string | undefined {
  const normalized = planType?.trim();
  if (!normalized) return undefined;
  const labels: Record<string, string> = {
    free: "Free",
    plus: "Plus",
    pro: "Pro",
    prolite: "Pro Lite",
    team: "Team",
    business: "Business",
    enterprise: "Enterprise",
    edu: "Edu",
  };
  return `ChatGPT ${labels[normalized.toLowerCase()] ?? normalized}`;
}

function creditDetail(credits: UsageDocument["credits"]): UsageDetail | null {
  if (!credits) return null;
  if (credits.unlimited === true) {
    return { id: "credits", label: "Credits", value: "Unlimited" };
  }
  if (credits.has_credits === true) {
    return { id: "credits", label: "Credits", value: String(credits.balance ?? "Available") };
  }
  return { id: "credits", label: "Credits", value: "None" };
}

function resetCreditDetail(
  reset: UsageDocument["rate_limit_reset_credits"],
): UsageDetail | null {
  if (!reset) return null;
  const available = reset.available_count;
  if (available === undefined || available <= 0) return null;
  const applicable = reset.applicable_available_count;
  const suffix =
    applicable !== undefined && applicable !== available
      ? ` (${applicable} usable now)`
      : "";
  return { id: "reset-credits", label: "Reset credits", value: `${available}${suffix}` };
}

function modelLabel(key: string): string {
  const parts = key.split("-");
  if (parts[0]?.toLowerCase() === "gpt" && parts.length > 1) {
    const rest = parts
      .slice(2)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
    return `GPT-${parts[1]}${rest ? ` ${rest}` : ""}`;
  }
  return parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function modelDetails(modelUsage: UsageDocument["model_usage"]): UsageDetail[] {
  if (!modelUsage) return [];
  return Object.entries(modelUsage).flatMap(([model, usage]) => {
    const label = modelLabel(model);
    if (usage.available === true) {
      return [{ id: `model:${model}`, label, value: "Available" }];
    }
    if (usage.credits_would_enable === true) {
      return [{ id: `model:${model}`, label, value: "Needs credits" }];
    }
    return [];
  });
}

function messageDetail(
  id: string,
  label: string,
  range: number[] | null | undefined,
): UsageDetail | null {
  if (!range || range.length < 2) return null;
  const [min, max] = range;
  if (min === 0 && max === 0) return null;
  return { id, label, value: min === max ? String(min) : `${min}–${max}` };
}

/**
 * Maps ChatGPT's Codex usage payload. Windows carry the duration the provider
 * reports, so a weekly-only plan does not get an invented five-hour window.
 */
export function mapChatGptUsage(document: unknown, now = Date.now()): UsageReport {
  const parsed = usageSchema.safeParse(document);
  if (!parsed.success) {
    return {
      status: "error",
      error: "ChatGPT returned an unexpected usage report.",
    };
  }

  const data = parsed.data;
  const windows = [
    mapWindow(data.rate_limit?.primary_window, "primary", now),
    mapWindow(data.rate_limit?.secondary_window, "secondary", now),
  ].filter((window): window is UsageWindow => window !== null);

  if (windows.length === 0) {
    return unavailable({
      kind: "no_quota",
      detail: "ChatGPT is not reporting an active rate-limit window for this account.",
    });
  }

  const details: UsageDetail[] = [];
  if (data.rate_limit?.limit_reached === true) {
    details.push({ id: "limit", label: "Rate limit", value: "Reached" });
  }
  const credits = creditDetail(data.credits);
  if (credits) details.push(credits);
  if (data.credits?.overage_limit_reached === true) {
    details.push({ id: "overage", label: "Overage limit", value: "Reached" });
  }
  if (data.spend_control?.reached === true) {
    details.push({ id: "spend-control", label: "Spend limit", value: "Reached" });
  }
  const resets = resetCreditDetail(data.rate_limit_reset_credits);
  if (resets) details.push(resets);
  details.push(...modelDetails(data.model_usage));
  const localMessages = messageDetail(
    "local-messages",
    "Local messages",
    data.credits?.approx_local_messages,
  );
  if (localMessages) details.push(localMessages);
  const cloudMessages = messageDetail(
    "cloud-messages",
    "Cloud messages",
    data.credits?.approx_cloud_messages,
  );
  if (cloudMessages) details.push(cloudMessages);

  const report: Extract<UsageReport, { status: "available" }> = {
    status: "available",
    windows,
    observedAt: new Date(now).toISOString(),
  };
  const label = planLabel(data.plan_type);
  if (label) report.planLabel = label;
  if (details.length > 0) report.details = details;
  return report;
}

function reportForStatus(status: number): UsageReport {
  if (status === 401) return unavailable({ kind: "rejected", status });
  if (status === 403) {
    return {
      status: "error",
      error: "ChatGPT refused the Codex login for usage.",
    };
  }
  if (status === 429) {
    return {
      status: "error",
      error: "ChatGPT rate limited the usage request. Try again shortly.",
    };
  }
  if (status >= 500) {
    return {
      status: "error",
      error: `ChatGPT usage is temporarily unavailable (HTTP ${status}).`,
    };
  }
  return {
    status: "error",
    error: `ChatGPT rejected the usage request (HTTP ${status}).`,
  };
}

export async function fetchChatGptUsage(
  deps: ChatGptUsageDependencies = {},
): Promise<UsageReport> {
  const credential = await resolveChatGptCredential(deps);
  if (credential.status === "missing") {
    return unavailable({
      kind: "no_quota",
      detail: "No Codex login found. Sign in with Codex to see ChatGPT usage.",
    });
  }
  if (credential.status !== "ok") {
    return unavailable({ kind: "no_quota", detail: credential.detail });
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${credential.accessToken}`,
    Accept: "application/json",
    "User-Agent": "paseo-sail/0.1.0",
  };
  if (credential.accountId) headers["chatgpt-account-id"] = credential.accountId;

  let response: Response;
  try {
    response = await fetchImpl(CHATGPT_USAGE_URL, {
      method: "GET",
      headers,
      redirect: "error",
      signal: timeoutSignal(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return {
      status: "error",
      error:
        name === "TimeoutError" || name === "AbortError"
          ? "ChatGPT did not respond in time."
          : "Could not reach ChatGPT.",
    };
  }

  if (!response.ok) return reportForStatus(response.status);

  let document: unknown;
  try {
    document = await response.json();
  } catch {
    return {
      status: "error",
      error: "ChatGPT returned an unreadable usage report.",
    };
  }

  return mapChatGptUsage(document, deps.now?.() ?? Date.now());
}

async function readTextFileOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
