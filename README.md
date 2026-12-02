# Sail Research and ChatGPT Usage for Paseo

A Paseo plugin that adds Sail Research to Paseo's native Usage view and adds
Sail Research and ChatGPT rows to the sidebar footer. The Sail card shows the
organization's credit balance in USD, its spend for the range Sail returns, and
total inference tokens. The ChatGPT row shows the rate-limit windows reported by
the Codex login.

The Sail card is built from
`GET https://api.sailresearch.com/v2/usage/summary?range=30d`. Sail may return a
shorter effective range, for example seven days for a free organization; the card
labels figures with the range Sail actually returned.

The ChatGPT row is built from
`GET https://chatgpt.com/backend-api/wham/usage`, using the OAuth token in
Codex's login store.

## Install

```bash
paseo plugin add git:PanosJee/paseo-sail
```

or from a checkout:

```bash
npm install
paseo plugin add .
```

Restart Paseo if the plugin does not appear under Settings, Usage.

## Credentials

The plugin resolves one account per daemon host, in this order, and rereads it on
every refresh so key rotation works without a restart:

1. `SAIL_API_KEY` in the daemon environment.
2. Sail's stored login at `$SAIL_HOME/auth.toml`, defaulting to
   `~/.sail/auth.toml`. The matching `config.toml` must declare the production
   API target (`https://api.sailresearch.com`) and mode `prod`; a staging or
   self-hosted login is refused before any request is made.

The plugin never writes either file and never prints the key.

ChatGPT usage comes from Codex's ChatGPT login at `$CODEX_HOME/auth.json`,
defaulting to `~/.codex/auth.json`. Only a login with `auth_mode: "chatgpt"` is
used; API-key logins are refused because the endpoint describes the ChatGPT plan,
not an API key. Sign in with `codex login` if the sidebar row is missing. The
plugin rereads the file on every refresh, never writes it, and never prints its
tokens. If the access token has expired, run Codex once to refresh it.

## Supported figures

### Sail Research

| Field | Source | Display |
|---|---|---|
| Credit balance | `balance` in fractional cents | USD balance, negative values preserved |
| Spend | `period_spend`, falling back to product spend | USD for the returned range |
| Inference spend | `product_spend.inference` | USD |
| Sailbox spend | `product_spend.sailboxes` | USD |
| Inference tokens | `tokens.total` | Integer with separators |

Special cases:

- `balance_unavailable` shows `Credit balance: Unavailable` while keeping spend
  and token details.
- `empty` shows zero spend and an explicit "no billed usage" line instead of an
  empty card.
- `has_metronome_customer: false` reports that the organization has no billing
  account instead of presenting zeroed figures as real data.
- HTTP 401 produces a rejected-credential state; 402, 403, 429 and 5xx produce
  short local messages that never include the API response body or the key.

### ChatGPT

The row shows the pinned rate-limit windows in the sidebar footer; its popover
shows the plan, every reported window, reset times, credits, reset credits, and
model access. It deliberately does not register a second Usage-view source:
Paseo's built-in Codex card already covers the same ChatGPT account, so adding
one produced two cards for one login.

| Field | Source | Display |
|---|---|---|
| Rate-limit windows | `rate_limit.primary_window` and `rate_limit.secondary_window` | Percent used, labelled by the duration ChatGPT reports |
| Reset time | `reset_at`, falling back to `reset_after_seconds` | Local date and time in the popover |
| Plan | `plan_type` | Popover title, for example `ChatGPT Pro Lite` |
| Credits | `credits` | Balance, `Unlimited`, or `None` |
| Reset credits | `rate_limit_reset_credits` | Available count, noting how many apply now |
| Model access | `model_usage` | Humanized model name and `Available` / `Needs credits` |
| Limits | `limit_reached`, `overage_limit_reached`, `spend_control.reached` | `Reached` rows, only when hit |
| Approx. messages | `credits.approx_*_messages` | Local and cloud ranges, only when non-zero |

The plugin uses the duration in each window instead of assuming a five-hour and
weekly pair. A plan that reports one weekly window therefore shows one `wk`
window, not an invented five-hour limit. A response with no window is treated as
unavailable rather than as zero usage.

## Development

```bash
npm run check      # tsc --noEmit and node:test through tsx
npm pack --dry-run # inspect the published file list
```

The tests cover credential precedence and rotation, production-target checks,
cents-to-USD conversion, effective-range labels, partial billing data, and API
error handling.

## License

MIT
