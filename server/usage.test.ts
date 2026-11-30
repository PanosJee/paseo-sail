import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverAccounts, fetchUsageReport, mapSummary } from "./usage.js";

const summary = {
  available: true,
  empty: false,
  range: "7d",
  effective_range: "7d",
  plan_limited: true,
  balance: 123456,
  period_spend: 73795.09,
  product_spend: { inference: 54321.5, sailboxes: 19473.59 },
  tokens: { total: 2637290778 },
};

function depsWith(response: Response, calls: Array<[string, RequestInit | undefined]> = []) {
  return {
    env: { SAIL_API_KEY: "sk_test" },
    homeDir: "/nonexistent",
    fetchImpl: (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return response;
    }) as typeof fetch,
  };
}

test("maps cents to USD, keeps the returned range, and formats details", () => {
  const report = mapSummary(summary);
  assert.equal(report.status, "available");
  if (report.status !== "available") return;

  assert.deepEqual(report.windows, []);
  assert.deepEqual(report.balances, [
    {
      id: "credit-balance",
      label: "Credit balance",
      remaining: 1234.56,
      unit: "usd",
      tone: "ok",
    },
  ]);
  assert.deepEqual(
    report.details?.map((detail) => [detail.label, detail.value]),
    [
      ["Spend, last 7 days", "$737.95"],
      ["Inference spend", "$543.22"],
      ["Sailbox spend", "$194.74"],
      ["Inference tokens", "2,637,290,778"],
      ["Report range", "Limited to the last 7 days by the Sail plan"],
    ],
  );
});

test("preserves a negative credit balance", () => {
  const report = mapSummary({ ...summary, balance: -2500 });
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.balances?.[0].remaining, -25);
  assert.equal(report.balances?.[0].tone, "danger");
});

test("an unavailable balance keeps spend and token totals", () => {
  const report = mapSummary({ ...summary, balance: null, balance_unavailable: true });
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.balances?.length, 0);
  assert.ok(report.details?.some((detail) => detail.value === "Unavailable"));
  assert.ok(report.details?.some((detail) => detail.value === "$737.95"));
});

test("zero activity is shown, not hidden", () => {
  const report = mapSummary({
    ...summary,
    empty: true,
    period_spend: 0,
    product_spend: { inference: 0, sailboxes: 0 },
    tokens: { total: 0 },
  });
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.details?.find((detail) => detail.id === "spend")?.value, "$0.00");
  assert.equal(
    report.details?.find((detail) => detail.id === "activity")?.value,
    "No billed usage in the last 7 days",
  );
});

test("an organization without billing is distinguished from zero usage", () => {
  const report = mapSummary({ ...summary, has_metronome_customer: false });
  assert.equal(report.status, "unavailable");
  if (report.status !== "unavailable") return;
  assert.equal(report.problem.kind, "no_quota");
  if (report.problem.kind === "no_quota") assert.match(report.problem.detail, /no billing/);
});

test("an unavailable provider report is surfaced verbatim", () => {
  const report = mapSummary({ available: false });
  assert.deepEqual(report, {
    status: "unavailable",
    problem: {
      kind: "no_quota",
      detail: "Sail Research reports that usage is unavailable for this organization.",
    },
  });
});

test("malformed payloads become a safe error", () => {
  assert.deepEqual(mapSummary({ balance: "not a number" }), {
    status: "error",
    error: "Sail Research returned an unexpected usage summary.",
  });
});

test("requests 30 days with bearer auth and rejects redirects", async () => {
  const calls: Array<[string, RequestInit | undefined]> = [];
  const report = await fetchUsageReport(
    depsWith(
      new Response(JSON.stringify(summary), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
      calls,
    ),
  );

  assert.equal(report.status, "available");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://api.sailresearch.com/v2/usage/summary?range=30d");
  assert.equal(calls[0][1]?.redirect, "error");
  assert.equal(
    (calls[0][1]?.headers as Record<string, string>).Authorization,
    "Bearer sk_test",
  );
});

test("401 reports a rejected credential", async () => {
  const report = await fetchUsageReport(depsWith(new Response("nope", { status: 401 })));
  assert.deepEqual(report, {
    status: "unavailable",
    problem: { kind: "rejected", status: 401 },
  });
});

test("402 handles disabled keys and 429 handles rate limits", async () => {
  const disabled = await fetchUsageReport(depsWith(new Response("", { status: 402 })));
  assert.equal(disabled.status, "error");
  if (disabled.status === "error") assert.match(disabled.error, /disabled/);

  const limited = await fetchUsageReport(depsWith(new Response("", { status: 429 })));
  assert.equal(limited.status, "error");
  if (limited.status === "error") assert.match(limited.error, /rate limited/);
});

test("server failures include only the status, never a response body", async () => {
  const report = await fetchUsageReport(
    depsWith(new Response("sk_test leaked", { status: 503 })),
  );
  assert.deepEqual(report, {
    status: "error",
    error: "Sail Research usage is temporarily unavailable (HTTP 503).",
  });
});

test("network failures do not surface credential-bearing errors", async () => {
  const report = await fetchUsageReport({
    env: { SAIL_API_KEY: "sk_test" },
    homeDir: "/nonexistent",
    fetchImpl: (async () => {
      throw new Error("connect failed for Bearer sk_test");
    }) as typeof fetch,
  });
  assert.deepEqual(report, {
    status: "error",
    error: "Could not reach Sail Research.",
  });
});

test("discovery is silent without a credential and stable with one", async () => {
  const none = await discoverAccounts({ env: {}, homeDir: "/nonexistent" });
  assert.deepEqual(none, []);

  const one = await discoverAccounts({ env: { SAIL_API_KEY: "sk_test" }, homeDir: "/nonexistent" });
  assert.deepEqual(one, [{ key: "sail-research", label: "Sail Research", input: {} }]);
});

test("a missing login never reaches the network", async () => {
  let called = false;
  const report = await fetchUsageReport({
    env: { SAIL_HOME: "/nonexistent" },
    homeDir: "/nonexistent",
    fetchImpl: (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch,
  });
  assert.equal(called, false);
  assert.equal(report.status, "unavailable");
  if (report.status === "unavailable" && report.problem.kind === "no_quota") {
    assert.match(report.problem.detail, /No Sail Research credential/);
  }
});
