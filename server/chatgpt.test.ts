import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  accountIdFromAccessToken,
  CHATGPT_USAGE_URL,
  codexHome,
  fetchChatGptUsage,
  mapChatGptUsage,
  resolveChatGptCredential,
} from "./chatgpt.js";

const NOW = 1_796_000_000_000;
const ACCESS_TOKEN = "header.eyJodHRwczovL2FwaS5vcGVuYWkuY29tL2F1dGgiOnt9fQ.signature";

async function loginDir(auth: unknown) {
  const directory = await mkdtemp(join(tmpdir(), "paseo-chatgpt-"));
  await writeFile(join(directory, "auth.json"), JSON.stringify(auth));
  return directory;
}

function chatGptAuth(overrides: Record<string, unknown> = {}) {
  return {
    auth_mode: "chatgpt",
    tokens: {
      access_token: ACCESS_TOKEN,
      account_id: "acct-123",
    },
    ...overrides,
  };
}

function depsWith(
  response: Response,
  calls: Array<[string, RequestInit | undefined]> = [],
  overrides: Record<string, unknown> = {},
) {
  return {
    env: { CODEX_HOME: "/nonexistent" },
    homeDir: "/nonexistent",
    readTextFile: async () => JSON.stringify(chatGptAuth()),
    now: () => NOW,
    fetchImpl: (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return response;
    }) as typeof fetch,
    ...overrides,
  };
}

test("CODEX_HOME and ~ resolve against the user home", () => {
  assert.equal(codexHome({}, "/home/me"), "/home/me/.codex");
  assert.equal(codexHome({ CODEX_HOME: "~/alt" }, "/home/me"), "/home/me/alt");
  assert.equal(codexHome({ CODEX_HOME: "/srv/codex" }, "/home/me"), "/srv/codex");
});

test("the account id falls back to the access-token claim", () => {
  const payload = Buffer.from(
    JSON.stringify({
      "https://api.openai.com/auth": { chatgpt_account_id: "acct-from-claim" },
    }),
  ).toString("base64url");
  assert.equal(accountIdFromAccessToken(`x.${payload}.y`), "acct-from-claim");
  assert.equal(accountIdFromAccessToken("not-a-jwt"), null);
});

test("reads a ChatGPT login and prefers Codex's stored account id", async () => {
  const homeDir = await loginDir(chatGptAuth());
  assert.deepEqual(
    await resolveChatGptCredential({ env: { CODEX_HOME: homeDir }, homeDir: "/nonexistent" }),
    { status: "ok", accessToken: ACCESS_TOKEN, accountId: "acct-123" },
  );

  const claimDir = await loginDir(
    chatGptAuth({ tokens: { access_token: ACCESS_TOKEN } }),
  );
  const credential = await resolveChatGptCredential({
    env: { CODEX_HOME: claimDir },
    homeDir: "/nonexistent",
  });
  assert.equal(credential.status, "ok");
  if (credential.status === "ok") assert.equal(credential.accountId, null);
});

test("refuses API-key logins and malformed stores", async () => {
  const apiKeyDir = await loginDir(chatGptAuth({ auth_mode: "apikey" }));
  const apiKey = await resolveChatGptCredential({
    env: { CODEX_HOME: apiKeyDir },
    homeDir: "/nonexistent",
  });
  assert.equal(apiKey.status, "invalid");
  if (apiKey.status === "invalid") assert.match(apiKey.detail, /not signed in/);

  const brokenDir = await loginDir({ auth_mode: "chatgpt", tokens: {} });
  const broken = await resolveChatGptCredential({
    env: { CODEX_HOME: brokenDir },
    homeDir: "/nonexistent",
  });
  assert.equal(broken.status, "invalid");
});

test("maps a weekly window and credits without inventing a five-hour window", () => {
  const report = mapChatGptUsage(
    {
      plan_type: "prolite",
      rate_limit: {
        primary_window: {
          used_percent: 27,
          limit_window_seconds: 604800,
          reset_at: 1_796_150_341,
        },
        secondary_window: null,
      },
      credits: { has_credits: true, balance: "12" },
    },
    NOW,
  );

  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.planLabel, "ChatGPT Pro Lite");
  assert.deepEqual(report.windows, [
    {
      id: "weekly",
      label: "Weekly",
      shortLabel: "wk",
      usedPct: 27,
      remainingPct: 73,
      resetsAt: new Date(1_796_150_341 * 1000).toISOString(),
      durationSeconds: 604800,
      summary: true,
      tone: "ok",
    },
  ]);
  assert.deepEqual(report.details, [{ id: "credits", label: "Credits", value: "12" }]);
});

test("maps both provider windows and uses the reset countdown when needed", () => {
  const report = mapChatGptUsage(
    {
      rate_limit: {
        primary_window: {
          used_percent: 44,
          limit_window_seconds: 18000,
          reset_after_seconds: 3600,
        },
        secondary_window: {
          used_percent: 12,
          limit_window_seconds: 604800,
          reset_at: 1_796_150_341,
        },
      },
    },
    NOW,
  );

  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.deepEqual(
    report.windows.map((window) => [window.id, window.shortLabel, window.usedPct]),
    [
      ["five_hour", "5h", 44],
      ["weekly", "wk", 12],
    ],
  );
  assert.equal(report.windows[0].resetsAt, new Date(NOW + 3600_000).toISOString());
});

test("an account with no credits reports None rather than a fake zero balance", () => {
  const report = mapChatGptUsage(
    {
      credits: { has_credits: false, unlimited: false, balance: "0" },
      rate_limit: {
        primary_window: { used_percent: 27, limit_window_seconds: 604800 },
      },
    },
    NOW,
  );
  assert.equal(report.status, "available");
  if (report.status === "available") {
    assert.deepEqual(report.details, [{ id: "credits", label: "Credits", value: "None" }]);
  }
});

test("surfaces reset credits, model access, and limit state", () => {
  const report = mapChatGptUsage(
    {
      rate_limit: {
        limit_reached: true,
        primary_window: { used_percent: 100, limit_window_seconds: 604800 },
      },
      model_usage: { "gpt-6-astra": { available: true } },
      credits: {
        has_credits: false,
        overage_limit_reached: true,
        approx_local_messages: [12, 20],
      },
      spend_control: { reached: true },
      rate_limit_reset_credits: { available_count: 3, applicable_available_count: 0 },
    },
    NOW,
  );

  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.deepEqual(report.details, [
    { id: "limit", label: "Rate limit", value: "Reached" },
    { id: "credits", label: "Credits", value: "None" },
    { id: "overage", label: "Overage limit", value: "Reached" },
    { id: "spend-control", label: "Spend limit", value: "Reached" },
    { id: "reset-credits", label: "Reset credits", value: "3 (0 usable now)" },
    { id: "model:gpt-6-astra", label: "GPT-6 Astra", value: "Available" },
    { id: "local-messages", label: "Local messages", value: "12–20" },
  ]);
});

test("an account with no rate-limit window is unavailable, not zero usage", () => {
  const report = mapChatGptUsage({ rate_limit: null }, NOW);
  assert.equal(report.status, "unavailable");
  if (report.status === "unavailable" && report.problem.kind === "no_quota") {
    assert.match(report.problem.detail, /active rate-limit window/);
  }
});

test("malformed payloads become a safe error", () => {
  assert.deepEqual(mapChatGptUsage({ rate_limit: { primary_window: { used_percent: "x" } } }, NOW), {
    status: "error",
    error: "ChatGPT returned an unexpected usage report.",
  });
});

test("requests the ChatGPT usage endpoint with both identity headers", async () => {
  const calls: Array<[string, RequestInit | undefined]> = [];
  const report = await fetchChatGptUsage(
    depsWith(
      new Response(
        JSON.stringify({
          rate_limit: {
            primary_window: { used_percent: 27, limit_window_seconds: 604800 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
      calls,
    ),
  );

  assert.equal(report.status, "available");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], CHATGPT_USAGE_URL);
  assert.equal(calls[0][1]?.redirect, "error");
  const headers = calls[0][1]?.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${ACCESS_TOKEN}`);
  assert.equal(headers["chatgpt-account-id"], "acct-123");
});

test("401 reports a rejected credential and never returns the token", async () => {
  const report = await fetchChatGptUsage(
    depsWith(new Response(`leaked ${ACCESS_TOKEN}`, { status: 401 })),
  );
  assert.equal(report.status, "unavailable");
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /leaked/);
  assert.doesNotMatch(serialized, new RegExp(ACCESS_TOKEN.slice(0, 12)));
});

test("network failures do not surface credential-bearing errors", async () => {
  const report = await fetchChatGptUsage(
    depsWith(
      new Response(""),
      [],
      {
        fetchImpl: (async () => {
          throw new Error(`connect failed for Bearer ${ACCESS_TOKEN}`);
        }) as typeof fetch,
      },
    ),
  );
  assert.deepEqual(report, { status: "error", error: "Could not reach ChatGPT." });
});

test("auth.json with an EOF-only read is treated as invalid, not a crash", async () => {
  const report = await fetchChatGptUsage(
    depsWith(new Response(""), [], { readTextFile: async () => "" }),
  );
  assert.equal(report.status, "unavailable");
});
