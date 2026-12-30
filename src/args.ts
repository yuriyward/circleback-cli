import { usage } from "./errors.ts";

const BOOLEAN = new Set(["json", "help", "private"]);
export interface Parsed {
  words: string[];
  flags: Map<string, string>;
  bools: Set<string>;
}
const optionValue = (
  argv: string[],
  index: number,
  name: string,
  flags: Map<string, string>
) => {
  const value = argv[index];
  if (value === undefined || value.startsWith("--")) {
    throw usage(`--${name} needs a value`);
  }
  if (flags.has(name)) {
    throw usage(`--${name} given twice`);
  }
  return value;
};

export const parseArgs = (argv: string[]): Parsed => {
  const words: string[] = [];
  const flags = new Map<string, string>();
  const bools = new Set<string>();
  const args = argv.entries();
  for (const [i, arg] of args) {
    if (arg === "-h") {
      bools.add("help");
    } else if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (BOOLEAN.has(name)) {
        bools.add(name);
      } else {
        flags.set(name, optionValue(argv, i + 1, name, flags));
        args.next();
      }
    } else {
      if (flags.size || bools.size > (bools.has("json") ? 1 : 0)) {
        throw usage(`Unexpected argument ${JSON.stringify(arg)}`);
      }
      words.push(arg);
    }
  }
  return { bools, flags, words };
};
export const allowOnly = (parsed: Parsed, names: string[]) => {
  for (const name of [...parsed.flags.keys(), ...parsed.bools]) {
    if (!["json", "help", "timezone", ...names].includes(name)) {
      throw usage(
        `Unknown option --${name} for ${parsed.words.join(" ")}`,
        `circleback-cli ${parsed.words.join(" ")} --help`
      );
    }
  }
};
/** A Circleback meeting id: letters, digits, - and _ (e.g. WRweb12iCBimU6Vo8cD7z). */
export const meetingId = (parsed: Parsed) => {
  const value = parsed.flags.get("id");
  if (value === undefined) {
    throw usage("--id is required", "circleback-cli meetings list");
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
    throw usage(
      "--id must be a meeting id from `meetings list` (letters, digits, -, _)",
      "circleback-cli meetings list"
    );
  }
  return value;
};
export const limit = (parsed: Parsed, fallback: number) => {
  const raw = parsed.flags.get("limit") ?? String(fallback);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw usage("--limit must be an integer from 1 to 100");
  }
  return n;
};
/** `--since YYYY-MM-DD`, a real calendar date. */
export const since = (parsed: Parsed) => {
  const raw = parsed.flags.get("since");
  if (raw === undefined) {
    // oxlint-disable-next-line unicorn/no-useless-undefined -- An omitted cutoff stays undefined.
    return undefined;
  }
  const groups = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(
    raw
  )?.groups;
  const y = Number(groups?.year);
  const m = Number(groups?.month);
  const d = Number(groups?.day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw usage("--since must be a date YYYY-MM-DD");
  }
  return { d, m, y };
};
/** `--timezone`, else `TZ`, else the system zone: an IANA name every date is shown in. */
export const timezone = (
  parsed: Parsed,
  env: Record<string, string | undefined>
) => {
  const zone =
    parsed.flags.get("timezone") ??
    env.TZ?.replace(/^:/u, "") ??
    Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
    }).resolvedOptions().timeZone;
  } catch {
    throw usage(
      `--timezone (or TZ) must be an IANA time zone such as America/New_York, not ${JSON.stringify(zone)}`
    );
  }
};
