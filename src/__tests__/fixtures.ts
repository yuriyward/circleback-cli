import type { Meeting, Segment } from "../api.ts";
import { run } from "../main.ts";
import type { Deps } from "../main.ts";

interface Seen {
  method: string;
  url: string;
  headers: Headers;
  signal?: AbortSignal | null | undefined;
}
export const KEY = "synthetic-circleback-key";
export const RECORDING =
  "https://storage.googleapis.com/circleback-recordings/m1.mp4?X-Goog-Signature=ab%2Fcd&X-Goog-Expires=86400";
const meeting = (
  id: string,
  createdAt: string,
  extra: Partial<Meeting> = {}
) => ({
  actionItems: [
    {
      assignee: { email: "ann@example.com", name: "Ann Example" },
      description: "Send the  draft\nby Friday",
      status: "PENDING",
      title: "Draft",
    },
  ],
  attendees: [
    { email: "ann@example.com", name: "Ann Example" },
    { email: "bo@example.com", name: "Bo Sample" },
  ],
  createdAt,
  duration: 1859.6,
  id,
  name: `Meeting ${id}`,
  notes: "#### Overview\n* Talked about the plan",
  privateNotes: "secret aside",
  recordingUrl: `https://storage.googleapis.com/circleback-recordings/${id}.mp4`,
  ...extra,
});
/** Unordered pages, as the API does not document an order. */
const PAGES = [
  [
    meeting("m2", "2026-11-08T10:00:00Z"),
    meeting("m0", "2026-11-06T22:59:00Z"),
  ],
  [
    meeting("m1", "2026-11-06T23:00:00Z", { recordingUrl: RECORDING }),
    meeting("m3", "2026-11-09T07:30:00Z"),
  ],
  [meeting("old", "2026-10-01T09:00:00Z")],
];
export const fake = (
  options: {
    transcript?: Segment[];
    status?: (s: Seen) => Response | undefined;
  } = {}
) => {
  const seen: Seen[] = [];
  const response = (url: string, init: RequestInit) => {
    const s = {
      headers: new Headers(init.headers),
      method: init.method ?? "GET",
      signal: init.signal,
      url,
    };
    seen.push(s);
    const override = options.status?.(s);
    if (override !== undefined) {
      return override;
    }
    const u = new URL(url);
    if (u.hostname === "storage.googleapis.com") {
      return new Response("video-bytes", {
        headers: { "content-type": "video/mp4" },
      });
    }
    if (u.pathname === "/api/meetings") {
      const page = Number(u.searchParams.get("cursor") ?? "0");
      const headers =
        page + 1 < PAGES.length
          ? {
              link: `<https://circleback.ai/api/meetings?cursor=${page + 1}>; rel="next"`,
            }
          : {};
      return Response.json(PAGES[page], { headers });
    }
    const transcript = /^\/api\/meeting\/[\w-]+\/transcript$/u.exec(u.pathname);
    if (transcript !== null) {
      return Response.json(
        options.transcript ?? [
          {
            speaker: "Ann Example",
            text: "Where do you live now?",
            timestamp: 0.4,
          },
          { speaker: "Bo Sample", text: "Krakow.", timestamp: 3725.2 },
        ]
      );
    }
    const one = /^\/api\/meeting\/(?<id>[\w-]+)$/u.exec(u.pathname);
    const found = PAGES.flat().find((m) => m.id === one?.groups?.id);
    return found === undefined
      ? Response.json(
          { code: "NOT_FOUND", error: "Meeting not found" },
          { status: 404 }
        )
      : Response.json(found);
  };
  const deps: Deps = {
    deadlineMs: 2000,
    env: { CIRCLEBACK_API_KEY: KEY, TZ: "Europe/Warsaw" },
    // oxlint-disable-next-line eslint/require-await -- Fixtures return synthetic responses without I/O.
    fetch: async (url, init) => response(url, init),
    sleep: async () => {
      await Promise.resolve();
    },
  };
  return {
    cli: async (argv: string[], more: Partial<Deps> = {}) =>
      await run(argv, { ...deps, ...more }),
    seen,
  };
};

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- The test names the expected fixture shape.
export const parse = <T>(text: string): T => {
  const value: unknown = JSON.parse(text);
  // SAFETY: Tests assert fields against the expected result type for the command under test.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Keep fixtures independent of the CLI's actual output types.
  return value as T;
};

interface Receipt {
  bytes: number;
  complete: boolean;
  id: string;
  path: string | null;
  type?: string | null;
  held?: boolean;
  file?: string;
  name?: string;
  sha256?: string;
}
export const receiptJson = (result: { stdout: string }) =>
  parse<Receipt>(result.stdout);

interface ErrorOutput {
  error: {
    code: string;
    recovery: string | null;
  };
}

export const errorJson = (result: { stderr: string }) =>
  parse<ErrorOutput>(result.stderr).error;
