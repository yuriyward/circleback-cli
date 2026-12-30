import { CliError } from "./errors.ts";
import { lookup } from "./lookup.ts";
import { isList, isNumber, isObject, isText } from "./wire.ts";

export const BASE = "https://circleback.ai/api";
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export interface Person {
  name?: string | null;
  email?: string | null;
}
export interface Meeting {
  id: string;
  name?: string | null;
  createdAt?: string;
  duration?: number | null;
  attendees?: Person[] | null;
  notes?: string | null;
  privateNotes?: string | null;
  actionItems?:
    | {
        title?: string | null;
        description?: string | null;
        assignee?: Person | null;
        status?: string | null;
      }[]
    | null;
  recordingUrl?: string | null;
}
export interface Segment {
  speaker?: string | null;
  text?: string | null;
  timestamp?: number | null;
}
export interface ApiOptions {
  key: string;
  fetch: Fetch;
  /** Waits between 429 retries; tests pass a fake. */
  sleep: (ms: number) => Promise<void>;
}
const RETRIES = 4;
/** Codes a credential-holding proxy may answer with (`{"error":{"code"}}`); they pass through unchanged. */
const GATE = {
  recording_timeout: "The recording did not finish within the proxy's deadline",
  recording_too_large: "The recording is larger than the proxy can return",
  refused: "The proxy refused this request (outside its policy)",
};

const errorCode = (status: number) => {
  switch (status) {
    case 401:
    case 403: {
      return "unauthorized";
    }
    case 404: {
      return "not_found";
    }
    case 429: {
      return "throttled";
    }
    default: {
      return "api_error";
    }
  }
};
const RECOVERY = {
  not_found: "circleback-cli meetings list",
  unauthorized: "check CIRCLEBACK_API_KEY (Circleback Settings → API keys)",
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This boundary reads status fields from untrusted JSON.
export const failure = (status: number, body: unknown): CliError => {
  const b = isObject(body) ? body : undefined;
  const error = b?.error;
  const gate = isObject(error) ? error.code : undefined;
  if (isText(gate) && Object.hasOwn(GATE, gate)) {
    const message = lookup(GATE, gate);
    if (message !== undefined) {
      return new CliError(gate, message, { details: { status } });
    }
  }
  const code = errorCode(status);
  const upstream = isText(b?.code) ? b.code : `http_${status}`;
  const message = isText(error) ? error : `Circleback returned ${status}`;
  return new CliError(code, message.slice(0, 300), {
    details: { status, upstream },
    recovery: lookup(RECOVERY, code),
  });
};
/** The `rel="next"` target of an RFC 8288 Link header, resolved against the request URL. */
export const nextLink = (header: string | null, base: string) => {
  for (const part of (header ?? "").split(/,(?=\s*<)/u)) {
    const groups = /^\s*<(?<target>[^>]*)>(?<parameters>.*)$/u.exec(
      part
    )?.groups;
    const target = groups?.target;
    if (
      target !== undefined &&
      /;\s*rel="?(?:[^"]*\s)?next(?:\s[^"]*)?"?\s*(?:;|$)/iu.test(
        groups?.parameters ?? ""
      )
    ) {
      return new URL(target, base).href;
    }
  }
  // oxlint-disable-next-line unicorn/no-useless-undefined -- No Link target is represented as undefined.
  return undefined;
};

const hasMeetingId = (
  value: unknown
): value is Omit<Meeting, "id"> & { id: string | number } =>
  isObject(value) && (isText(value.id) || isNumber(value.id));

// oxlint-disable-next-line anti-slop/no-unknown-returns -- Each endpoint checks its own response shape after status handling.
const readBody = async (response: Response): Promise<unknown> => {
  const raw = await response.text();
  try {
    const body: unknown = raw === "" ? null : JSON.parse(raw);
    return body;
  } catch {
    if (response.ok) {
      throw new CliError(
        "api_error",
        `Circleback returned non-JSON (${response.status})`
      );
    }
    return null;
  }
};

/** Read-only Circleback REST client: GET only, 429 waits Retry-After and retries. */
export class Circleback {
  private readonly options: ApiOptions;
  constructor(options: ApiOptions) {
    this.options = options;
  }
  private async get(
    url: string
  ): Promise<{ body: unknown; response: Response }> {
    for (let attempt = 0; ; attempt += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Start a retry only after the previous attempt completes.
      const response = await this.options.fetch(url, {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.options.key}`,
        },
        method: "GET",
        redirect: "error",
      });
      // oxlint-disable-next-line eslint/no-await-in-loop -- Classify this response before issuing another request.
      const body = await readBody(response);
      if (response.status === 429 && attempt < RETRIES) {
        const after = Number(response.headers.get("retry-after"));
        // oxlint-disable-next-line eslint/no-await-in-loop -- Observe Retry-After before sending the next GET.
        await this.options.sleep(
          Math.min(
            Number.isFinite(after) && after >= 0
              ? after * 1000
              : 1000 * 2 ** attempt,
            60_000
          )
        );
        continue;
      }
      if (!response.ok) {
        throw failure(response.status, body);
      }
      return { body, response };
    }
  }
  /** One page of meetings; `next` is the Link target, checked to stay on the meetings list. */
  async page(
    url: string
  ): Promise<{ meetings: Meeting[]; next: string | undefined }> {
    const { body, response } = await this.get(url);
    if (!isList(body) || !body.every(hasMeetingId)) {
      throw new CliError(
        "api_error",
        "Circleback meetings list is not an array of meetings"
      );
    }
    const next = nextLink(response.headers.get("link"), url);
    if (next !== undefined && !next.startsWith(`${BASE}/meetings?`)) {
      throw new CliError(
        "api_error",
        "Circleback paging left the meetings list"
      );
    }
    return { meetings: body.map((m) => ({ ...m, id: String(m.id) })), next };
  }
  async meeting(id: string): Promise<Meeting> {
    const { body } = await this.get(`${BASE}/meeting/${id}`);
    if (!isObject(body) || isList(body)) {
      throw new CliError("api_error", "Circleback meeting is not an object");
    }
    return { ...body, id };
  }
  async transcript(id: string): Promise<Segment[]> {
    const { body } = await this.get(`${BASE}/meeting/${id}/transcript`);
    if (!isList(body)) {
      throw new CliError(
        "api_error",
        "Circleback transcript is not an array of segments"
      );
    }
    // SAFETY: The endpoint supplies segment fields. Retain the array-only check before rendering them.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserve existing handling of segment fields.
    return body as Segment[];
  }
}
