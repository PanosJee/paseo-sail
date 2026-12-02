# Sail Research and ChatGPT Usage

Adds Sail Research to Paseo's native Usage view and adds Sail Research and
ChatGPT rows to the sidebar footer. Sail shows an organization's credit balance,
spend, and total inference tokens. ChatGPT shows the rate-limit windows, credits,
reset credits, and model access reported by the Codex login.

## How it works

Paseo asks the plugin for a usage report and the plugin reads credentials from
the daemon host. For Sail, it uses `SAIL_API_KEY` or Sail's login under
`~/.sail` and makes one read-only request to the production Sail usage endpoint.
For ChatGPT, it uses Codex's ChatGPT login at `~/.codex/auth.json` (or
`$CODEX_HOME/auth.json`) and requests ChatGPT's usage endpoint. Both responses are
mapped to usage windows and detail rows. No background job runs and nothing is
cached on disk.

## Setup

Sail credentials, in order:

1. Set `SAIL_API_KEY` in the environment that starts the Paseo daemon.
2. Sign in with Sail on the same machine, which writes `auth.toml` and
   `config.toml` under `~/.sail` (or `$SAIL_HOME`). The stored login must target
   `https://api.sailresearch.com` in `prod` mode.

ChatGPT credentials:

- Sign in with Codex (`codex login`) on the same machine. Only a ChatGPT OAuth
  login is used; API-key logins are refused.

Credentials are reread on every refresh, so rotation does not require restarting
Paseo. The plugin supports macOS, Linux, and Windows wherever the Paseo daemon
runs, and requires Paseo 0.18.2 or newer.

## What it shows

The Sail card shows the credit balance, spend for the range Sail actually
returns, inference spend, Sailbox spend, and total inference tokens.

The ChatGPT sidebar row and popover show each rate-limit window ChatGPT reports,
its used percent, reset time, credits, reset credits, and model access. The plugin
uses the reported window duration, so a weekly-only plan does not get an invented
five-hour window. Paseo's built-in Codex card remains the native Usage-view card
for that account; the plugin does not register a duplicate.

## Data and limits

The plugin sends only the relevant credential to each provider and receives
usage data. It does not send prompts, tool output, or local session data, and it
does not write to Sail, ChatGPT, or either login store. Redirects are rejected,
response bodies are never shown in errors, and credentials are never logged.

One account of each kind is shown per daemon host. There is no account picker.
