import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  parseFlatToml,
  productionTarget,
  resolveCredential,
  sailHome,
} from "./credentials.js";

async function credentialDir(config: string | null, auth: string | null) {
  const directory = await mkdtemp(join(tmpdir(), "paseo-sail-"));
  if (config !== null) await writeFile(join(directory, "config.toml"), config);
  if (auth !== null) await writeFile(join(directory, "auth.toml"), auth);
  return directory;
}

const CONFIG = 'api_key_api_url = "https://api.sailresearch.com"\nmode = "prod"\n';

test("parses Sail's flat config strings", () => {
  assert.deepEqual(parseFlatToml('api_key = "sk_abc\\"def"\nmode = \'prod\' # note\n'), {
    api_key: 'sk_abc"def',
    mode: "prod",
  });
});

test("SAIL_HOME and ~ resolve against the user home", () => {
  assert.equal(sailHome({}, "/home/me"), "/home/me/.sail");
  assert.equal(sailHome({ SAIL_HOME: "~/alt" }, "/home/me"), "/home/me/alt");
  assert.equal(sailHome({ SAIL_HOME: "/srv/sail" }, "/home/me"), "/srv/sail");
});

test("a scratch API target is never treated as production", () => {
  assert.equal(productionTarget({ api_key_api_url: "https://staging.example.com" }).ok, false);
  assert.equal(productionTarget({ api_key_api_url: "http://api.sailresearch.com" }).ok, false);
  assert.equal(
    productionTarget({ api_key_api_url: "https://api.sailresearch.com:8443" }).ok,
    false,
  );
  assert.equal(
    productionTarget({ api_key_api_url: "https://api.sailresearch.com", mode: "dev" }).ok,
    false,
  );
  assert.equal(productionTarget({ api_key_api_url: "https://api.sailresearch.com" }).ok, true);
});

test("environment key takes precedence over the stored login", async () => {
  const homeDir = await credentialDir(CONFIG, 'api_key = "sk_file"\n');
  const credential = await resolveCredential({
    env: { SAIL_API_KEY: "sk_env", SAIL_HOME: homeDir },
    homeDir: "/nonexistent",
  });
  assert.deepEqual(credential, {
    status: "ok",
    apiKey: "sk_env",
    source: "env",
    apiOrigin: "https://api.sailresearch.com",
  });
});

test("the stored login is reread on every refresh", async () => {
  const homeDir = await credentialDir(CONFIG, 'api_key = "sk_first"\n');
  const options = { env: { SAIL_HOME: homeDir }, homeDir: "/nonexistent" };

  assert.equal((await resolveCredential(options)).status, "ok");
  await writeFile(join(homeDir, "auth.toml"), 'api_key = "sk_second"\n');
  const rotated = await resolveCredential(options);

  assert.equal(rotated.status, "ok");
  if (rotated.status === "ok") assert.equal(rotated.apiKey, "sk_second");
});

test("missing and incomplete logins are distinguished", async () => {
  const empty = await credentialDir(null, null);
  assert.deepEqual(
    await resolveCredential({ env: { SAIL_HOME: empty }, homeDir: "/nonexistent" }),
    { status: "missing" },
  );

  const noAuth = await credentialDir(CONFIG, null);
  assert.equal(
    (await resolveCredential({ env: { SAIL_HOME: noAuth }, homeDir: "/nonexistent" })).status,
    "invalid",
  );

  const noConfig = await credentialDir(null, 'api_key = "sk_file"\n');
  assert.equal(
    (await resolveCredential({ env: { SAIL_HOME: noConfig }, homeDir: "/nonexistent" })).status,
    "unsupported",
  );
});

test("a non-production login is rejected without sending the token", async () => {
  const homeDir = await credentialDir(
    'api_key_api_url = "https://staging.example.com"\nmode = "prod"\n',
    'api_key = "sk_staging"\n',
  );
  const credential = await resolveCredential({
    env: { SAIL_HOME: homeDir },
    homeDir: "/nonexistent",
  });
  assert.equal(credential.status, "unsupported");
  if (credential.status === "unsupported") {
    assert.match(credential.detail, /staging\.example\.com/);
    assert.doesNotMatch(credential.detail, /sk_staging/);
  }
});
