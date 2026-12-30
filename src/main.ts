#!/usr/bin/env bun
import { Circleback } from "./api.ts";
import type { Fetch } from "./api.ts";
import { parseArgs, timezone } from "./args.ts";
import { meetingsExport, meetingsRead, transcriptsRead } from "./commands.ts";
import { CliError, usage } from "./errors.ts";
import { help } from "./help.ts";
import { meetingsList } from "./list.ts";
import { lookup } from "./lookup.ts";
import { recordingsDownload } from "./recordings.ts";

export const SCHEMA_VERSION = 1;
export interface Deps {
  env: Record<string, string | undefined>;
  fetch: Fetch;
  sleep: (ms: number) => Promise<void>;
  /** Recording download deadline; under a proxy with its own deadline, keep this shorter. */
  deadlineMs: number;
}
export interface Result {
  exitCode: number;
  stdout: string;
  stderr: string;
}
const defaults: Deps = {
  deadlineMs: 90_000,
  env: process.env,
  fetch: async (url, init) => await fetch(url, init),
  sleep: async (ms) => {
    await Bun.sleep(ms);
  },
};
/** CIRCLEBACK_RECORDING_TIMEOUT (whole seconds, 1..86400) replaces the default recording deadline. */
const recordingDeadline = (deps: Deps) => {
  const raw = deps.env.CIRCLEBACK_RECORDING_TIMEOUT;
  if (raw === undefined) {
    return deps.deadlineMs;
  }
  const seconds = /^[1-9][0-9]{0,4}$/u.test(raw) ? Number(raw) : 0;
  if (!seconds || seconds > 86_400) {
    throw usage(
      "CIRCLEBACK_RECORDING_TIMEOUT must be whole seconds from 1 to 86400"
    );
  }
  return seconds * 1000;
};
const dispatch = async (argv: string[], deps: Deps) => {
  const parsed = parseArgs(argv);
  const key = parsed.words.join(" ");
  if (parsed.bools.has("help") || !parsed.words.length) {
    return { json: { help: help(key) }, text: help(key) };
  }
  const zone = () => timezone(parsed, deps.env);
  const commands = {
    "meetings export": async (api: Circleback) =>
      await meetingsExport(api, zone(), parsed),
    "meetings list": async (api: Circleback) =>
      await meetingsList(api, zone(), parsed),
    "meetings read": async (api: Circleback) =>
      await meetingsRead(api, zone(), parsed),
    "recordings download": async (api: Circleback) =>
      await recordingsDownload(
        api,
        { ...deps, deadlineMs: recordingDeadline(deps) },
        parsed
      ),
    "transcripts read": async (api: Circleback) =>
      await transcriptsRead(api, parsed),
  };
  const command = lookup(commands, key);
  if (!command) {
    throw usage(`Unknown command ${JSON.stringify(key)}`);
  }
  const apiKey = deps.env.CIRCLEBACK_API_KEY;
  if (apiKey === undefined || apiKey === "") {
    throw new CliError("auth_missing", "CIRCLEBACK_API_KEY is not set", {
      recovery:
        "create a read-only key in Circleback Settings → API keys and export CIRCLEBACK_API_KEY",
    });
  }
  return await command(
    new Circleback({ fetch: deps.fetch, key: apiKey, sleep: deps.sleep })
  );
};
const renderError = (e: CliError, json: boolean): Result => {
  const recovery =
    e.recovery === undefined || e.recovery === "" ? "" : `\ntry: ${e.recovery}`;
  const stderr = json
    ? `${JSON.stringify({ error: { code: e.code, message: e.message, recovery: e.recovery ?? null, ...e.details }, schemaVersion: SCHEMA_VERSION })}\n`
    : `error ${e.code}: ${e.message}${recovery}\n`;
  return { exitCode: e.exitCode, stderr, stdout: "" };
};

export const run = async (
  argv: string[],
  overrides: Partial<Deps> = {}
): Promise<Result> => {
  const deps = { ...defaults, ...overrides };
  const json = argv.includes("--json");
  try {
    const out = await dispatch(argv, deps);
    return {
      exitCode: 0,
      stderr: "",
      stdout: json
        ? `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...out.json })}\n`
        : out.text,
    };
  } catch (error) {
    if (error instanceof CliError) {
      return renderError(error, json);
    }
    const code = error instanceof TypeError ? "network" : "internal";
    const message =
      error instanceof Error ? error.message.slice(0, 200) : "failed";
    return renderError(new CliError(code, message), json);
  }
};
export { HELP } from "./help.ts";
if (import.meta.main) {
  const result = await run(Bun.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
