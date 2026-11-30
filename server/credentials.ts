import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const PRODUCTION_API_ORIGIN = "https://api.sailresearch.com";

export type Credential =
  | {
      status: "ok";
      apiKey: string;
      source: "env" | "file";
      apiOrigin: string;
    }
  | { status: "missing" }
  | { status: "unsupported"; detail: string }
  | { status: "invalid"; detail: string };

export interface CredentialOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  readTextFile?: (path: string) => Promise<string | null>;
}

/**
 * Sail's config files are flat `key = "value"` documents. A full TOML parser is
 * unnecessary here and would add a runtime dependency for two files.
 */
export function parseFlatToml(raw: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const match =
      /^\s*([A-Za-z0-9_.-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(
        line,
      );
    if (!match) continue;
    values[match[1]] = match[2] !== undefined ? unescapeBasicString(match[2]) : match[3];
  }
  return values;
}

function unescapeBasicString(value: string): string {
  return value.replace(/\\(["\\])/g, "$1");
}

export function sailHome(env: NodeJS.ProcessEnv, home: string): string {
  const configured = env.SAIL_HOME?.trim();
  if (!configured) return join(home, ".sail");
  if (configured === "~") return home;
  if (configured.startsWith("~/")) return join(home, configured.slice(2));
  return resolve(configured);
}

/**
 * A login for a scratch or self-hosted API is not evidence about the production
 * organization. Its token must never be sent to the production endpoint.
 */
export function productionTarget(config: Record<string, string>):
  | { ok: true }
  | { ok: false; detail: string } {
  const rawUrl = config.api_key_api_url?.trim();
  if (!rawUrl) {
    return { ok: false, detail: "The stored Sail login does not declare an API target." };
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, detail: "The stored Sail login declares an unreadable API target." };
  }

  if (url.protocol !== "https:" || url.host !== "api.sailresearch.com") {
    return {
      ok: false,
      detail: `The stored Sail login targets ${url.host}, not production. Set SAIL_API_KEY for a production key.`,
    };
  }

  if (config.mode !== undefined && config.mode.trim() !== "prod") {
    return {
      ok: false,
      detail: `The stored Sail login is configured for ${config.mode}, not production. Set SAIL_API_KEY for a production key.`,
    };
  }

  return { ok: true };
}

/**
 * Reads the credential on every call so a rotated key in the environment or on
 * disk is picked up without restarting the daemon.
 */
export async function resolveCredential(
  options: CredentialOptions = {},
): Promise<Credential> {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const readTextFile = options.readTextFile ?? readTextFileOrNull;

  const envKey = env.SAIL_API_KEY?.trim();
  if (envKey) {
    return { status: "ok", apiKey: envKey, source: "env", apiOrigin: PRODUCTION_API_ORIGIN };
  }

  const directory = sailHome(env, home);
  const [configRaw, authRaw] = await Promise.all([
    readTextFile(join(directory, "config.toml")),
    readTextFile(join(directory, "auth.toml")),
  ]);

  if (configRaw === null && authRaw === null) return { status: "missing" };
  if (authRaw === null) {
    return { status: "invalid", detail: "The stored Sail login has no auth.toml." };
  }

  const auth = parseFlatToml(authRaw);
  const apiKey = auth.api_key?.trim();
  if (!apiKey) {
    return { status: "invalid", detail: "The stored Sail login contains no API key." };
  }

  if (configRaw === null) {
    return {
      status: "unsupported",
      detail: "The stored Sail login does not declare a production API target.",
    };
  }

  const target = productionTarget(parseFlatToml(configRaw));
  if (!target.ok) return { status: "unsupported", detail: target.detail };

  return {
    status: "ok",
    apiKey,
    source: "file",
    apiOrigin: PRODUCTION_API_ORIGIN,
  };
}

async function readTextFileOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
