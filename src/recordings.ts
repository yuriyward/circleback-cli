import { failure } from "./api.ts";
import type { Circleback, Fetch } from "./api.ts";
import { allowOnly, meetingId } from "./args.ts";
import type { Parsed } from "./args.ts";
import type { Output } from "./commands.ts";
import { CliError } from "./errors.ts";
import { install } from "./files.ts";
import { lookup } from "./lookup.ts";
import { isNumber, isObject, isText } from "./wire.ts";

const TYPES = {
  "audio/m4a": "m4a",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/webm": "weba",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
const extension = (type: string, url: string) =>
  lookup(TYPES, type) ??
  /\.(?<suffix>[a-z0-9]{2,5})$/iu
    .exec(new URL(url).pathname)
    ?.groups?.suffix?.toLowerCase() ??
  "bin";
/** A proxy that keeps the bytes on its own disk answers with this type and a receipt instead of the body. */
const HELD = "application/vnd.circleback-cli.held+json";
const LABEL = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/u;
const held = async (id: string, response: Response): Promise<Output> => {
  const raw: unknown = await response.json().catch(() => null);
  const r = isObject(raw) ? raw : undefined;
  if (
    !(
      isNumber(r?.bytes) &&
      Number.isSafeInteger(r.bytes) &&
      isText(r.file) &&
      LABEL.test(r.file) &&
      isText(r.name) &&
      LABEL.test(r.name) &&
      isText(r.sha256) &&
      /^[0-9a-f]{64}$/u.test(r.sha256)
    )
  ) {
    throw new CliError(
      "protocol",
      "Invalid held-recording receipt from the proxy",
      { recovery: "run the same command again" }
    );
  }
  const receipt = {
    bytes: r.bytes,
    complete: true,
    file: r.file,
    held: true,
    id,
    name: r.name,
    path: null,
    sha256: r.sha256,
    type: isText(r.type) ? r.type : null,
  };
  return { json: receipt, text: `${JSON.stringify(receipt)}\n` };
};
const saveRecording = async (
  response: Response,
  url: string,
  directory: string,
  id: string
): Promise<Output> => {
  const { body }: { body: ReadableStream<Uint8Array> | null } = response;
  if (!response.ok || body === null) {
    throw failure(response.status, await response.json().catch(() => null));
  }
  const type =
    (response.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase() ?? "";
  if (type === HELD) {
    return await held(id, response);
  }
  const filename = `circleback-${id}.${extension(type, url)}`;
  const { bytes, path } = await install(directory, filename, async (handle) => {
    let size = 0;
    for await (const chunk of body) {
      await handle.write(chunk);
      size += chunk.length;
    }
    return size;
  });
  const receipt = { bytes, complete: true, id, path, type: type || null };
  return { json: receipt, text: `${JSON.stringify(receipt)}\n` };
};

/** Download the signed recording without passing the API key or following redirects. */
export const recordingsDownload = async (
  api: Circleback,
  deps: { fetch: Fetch; deadlineMs: number },
  parsed: Parsed
): Promise<Output> => {
  allowOnly(parsed, ["id", "out"]);
  const id = meetingId(parsed);
  const { recordingUrl: url } = await api.meeting(id);
  if (!isText(url) || !url.startsWith("https://")) {
    throw new CliError("no_recording", `Meeting ${id} has no recording`, {
      recovery: `circleback-cli meetings read --id ${id}`,
    });
  }
  const signal = AbortSignal.timeout(deps.deadlineMs);
  try {
    const response = await deps.fetch(url, {
      headers: { accept: "*/*" },
      method: "GET",
      redirect: "error",
      signal,
    });
    return await saveRecording(
      response,
      url,
      parsed.flags.get("out") ?? ".",
      id
    );
  } catch (error) {
    // SAFETY: Only exact string matches on the optional system error code affect classification.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, eslint/prefer-destructuring -- Retain property access for thrown values.
    const code = (error as { code?: unknown }).code;
    if (signal.aborted) {
      throw new CliError(
        "recording_timeout",
        `The recording did not finish within ${deps.deadlineMs / 1000} s`,
        { recovery: "run the same command again" }
      );
    }
    if (code === "ENOSPC" || code === "EFBIG") {
      throw new CliError(
        "recording_too_large",
        "The recording does not fit the available space",
        { recovery: "run the same command again later" }
      );
    }
    throw error;
  }
};
