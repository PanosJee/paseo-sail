# Sail Research Usage for Paseo

A server-only Paseo plugin that adds Sail Research to Paseo's native Usage view.
It shows the organization's credit balance in USD, its spend for the range Sail
returns, and total inference tokens.

The card is built from `GET https://api.sailresearch.com/v2/usage/summary?range=30d`.
Sail may return a shorter effective range, for example seven days for a free
organization; the card labels figures with the range Sail actually returned.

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

## Supported figures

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
