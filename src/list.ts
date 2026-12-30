import { BASE } from "./api.ts";
import type { Circleback, Meeting } from "./api.ts";
import { allowOnly, limit, since } from "./args.ts";
import type { Parsed } from "./args.ts";
import { summary } from "./commands.ts";
import type { Output } from "./commands.ts";
import { CliError, usage } from "./errors.ts";
import { listLine, midnight } from "./format.ts";
import { isNumber, isObject, isText } from "./wire.ts";

/** Pages one `--since` scan reads; more fails rather than silently stopping. */
const MAX_PAGES = 200;
/**
 * The `--cursor` we print: in a `--since` scan, the date and the last meeting returned (newest first,
 * so later or removed meetings never shift what remains); else Circleback's page cursor and a skip.
 */
type Cursor =
  | { s: string; t: number; i: string }
  | { p: string | null; k: number };
const encode = (c: Cursor) =>
  Buffer.from(JSON.stringify(c)).toString("base64url");
const decode = (raw: string): Cursor => {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf-8")
    );
    const c = isObject(decoded) ? decoded : undefined;
    if (isText(c?.s) && isNumber(c?.t) && Number.isFinite(c.t) && isText(c.i)) {
      return { i: c.i, s: c.s, t: c.t };
    }
    if (
      (c?.p === null || isText(c?.p)) &&
      isNumber(c?.k) &&
      Number.isSafeInteger(c.k) &&
      c.k >= 0
    ) {
      return { k: c.k, p: c.p };
    }
  } catch {
    // Reported below.
  }
  throw usage(
    "--cursor must be the cursor a previous `meetings list` printed",
    "circleback-cli meetings list"
  );
};
const upstreamCursor = (next: string | undefined) =>
  next === undefined ? null : new URL(next).searchParams.get("cursor");
const time = (m: Meeting) => Date.parse(m.createdAt ?? "");
/** Newest first; ties by id, so the order is total and a cursor position is exact. */
const compareIds = (a: Meeting, b: Meeting) => {
  if (a.id < b.id) {
    return 1;
  }
  return a.id > b.id ? -1 : 0;
};
const newerFirst = (a: Meeting, b: Meeting) =>
  time(b) - time(a) || compareIds(a, b);
const pageUrl = (cursor: string | null) =>
  cursor === null
    ? `${BASE}/meetings`
    : `${BASE}/meetings?cursor=${encodeURIComponent(cursor)}`;
const listOutput = (
  zone: string,
  meetings: Meeting[],
  next: Cursor | null
): Output => {
  const cursor = next === null ? null : encode(next);
  const tail =
    cursor === null
      ? "complete: true"
      : `complete: false; next: circleback-cli meetings list --cursor ${cursor}`;
  return {
    json: {
      complete: cursor === null,
      cursor,
      meetings: meetings.map(summary),
    },
    text: `${[...meetings.map((m) => listLine(zone, m)), tail].join("\n")}\n`,
  };
};
/** Every page, kept from 00:00 that day in `zone`, newest first, after the cursor's meeting. */
const sinceList = async (
  api: Circleback,
  zone: string,
  day: { y: number; m: number; d: number },
  after: { t: number; i: string } | undefined,
  max: number
) => {
  const found = new Map<string, Meeting>();
  let url: string | undefined = pageUrl(null);
  for (let pages = 0; url !== undefined; pages += 1) {
    if (pages === MAX_PAGES) {
      throw new CliError(
        "api_error",
        `Circleback returned more than ${MAX_PAGES} pages of meetings`
      );
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- The next URL comes from this page.
    const page = await api.page(url);
    for (const m of page.meetings) {
      found.set(m.id, m);
    }
    url = page.next;
  }
  const cutoff = midnight(zone, day);
  const kept = [...found.values()]
    .filter((m) => time(m) >= cutoff)
    .toSorted(newerFirst)
    .filter(
      (m) =>
        !after ||
        newerFirst(
          { createdAt: new Date(after.t).toISOString(), id: after.i },
          m
        ) < 0
    );
  const shown = kept.slice(0, max);
  const last = shown.at(-1);
  const s = `${day.y}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;
  return listOutput(
    zone,
    shown,
    kept.length > max && last !== undefined
      ? { i: last.id, s, t: time(last) }
      : null
  );
};

const singlePage = async (
  api: Circleback,
  zone: string,
  at: Extract<Cursor, { p: string | null }>,
  max: number
) => {
  const page = await api.page(pageUrl(at.p));
  const rest = page.meetings.slice(at.k);
  if (rest.length > max) {
    return listOutput(zone, rest.slice(0, max), { k: at.k + max, p: at.p });
  }
  const next = upstreamCursor(page.next);
  if (page.next !== undefined && next === null) {
    throw new CliError(
      "api_error",
      "Circleback's next page link carries no cursor"
    );
  }
  return listOutput(
    zone,
    rest,
    page.next === undefined ? null : { k: 0, p: next }
  );
};

const cursorDay = (
  cursor: Extract<Cursor, { s: string }>,
  day: ReturnType<typeof since>
) => {
  const [year, month, date] = cursor.s.split("-");
  const y = Number(year);
  const m = Number(month);
  const d = Number(date);
  if (day && (day.y !== y || day.m !== m || day.d !== d)) {
    throw usage(
      "--cursor belongs to another --since date; drop --since or the cursor",
      "circleback-cli meetings list --cursor <c>"
    );
  }
  return { d, m, y };
};

/** Scans from the cursor position so applying the limit leaves the rest available. */
export const meetingsList = async (
  api: Circleback,
  zone: string,
  parsed: Parsed
): Promise<Output> => {
  allowOnly(parsed, ["since", "limit", "cursor"]);
  const raw = parsed.flags.get("cursor");
  const cursor = raw === undefined ? undefined : decode(raw);
  const day = since(parsed);
  if (cursor && "s" in cursor) {
    return await sinceList(
      api,
      zone,
      cursorDay(cursor, day),
      cursor,
      limit(parsed, 100)
    );
  }
  if (day) {
    if (cursor) {
      throw usage(
        "--since scans from the first page; drop --cursor",
        "circleback-cli meetings list --since <YYYY-MM-DD>"
      );
    }
    return await sinceList(api, zone, day, undefined, limit(parsed, 100));
  }
  return await singlePage(
    api,
    zone,
    cursor ?? { k: 0, p: null },
    limit(parsed, 25)
  );
};
