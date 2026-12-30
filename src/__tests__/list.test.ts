import { describe, expect, test } from "bun:test";

import { errorJson, fake, KEY, parse } from "./fixtures.ts";

interface ListOutput {
  complete: boolean;
  cursor: string | null;
  meetings: { id: string }[];
}
const listJson = (result: { stdout: string }) =>
  parse<ListOutput>(result.stdout);

describe("meetings list", () => {
  test("one page in compact text; the printed cursor continues to the last page", async () => {
    const { cli } = fake();
    const r = await cli(["meetings", "list"]);
    expect(r.exitCode).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines.slice(0, 2)).toEqual([
      "m2  2026-11-08 11:00  31:00  Meeting m2  Ann Example, Bo Sample",
      "m0  2026-11-06 23:59  31:00  Meeting m0  Ann Example, Bo Sample",
    ]);
    const cursor =
      /--cursor (?<cursor>\S+)$/u.exec(lines[2] ?? "")?.groups?.cursor ?? null;
    expect(lines[2]).toStartWith(
      "complete: false; next: circleback-cli meetings list --cursor "
    );
    const ids: string[] = [];
    let next: string | null = cursor;
    while (next !== null) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each result supplies the next cursor.
      const response = await cli([
        "meetings",
        "list",
        "--cursor",
        next,
        "--json",
      ]);
      const page = listJson(response);
      ids.push(...page.meetings.map((m: { id: string }) => m.id));
      next = page.cursor;
      expect(page.complete).toBe(next === null);
    }
    expect(ids).toEqual(["m1", "m3", "old"]);
  });
  test("--limit inside a page continues on the same page instead of skipping the rest", async () => {
    const { cli } = fake();
    const first = listJson(
      await cli(["meetings", "list", "--limit", "1", "--json"])
    );
    expect([first.meetings[0]?.id, first.complete]).toEqual(["m2", false]);
    const second = listJson(
      await cli([
        "meetings",
        "list",
        "--limit",
        "1",
        "--cursor",
        first.cursor ?? "",
        "--json",
      ])
    );
    expect(second.meetings[0]?.id).toBe("m0");
    const third = listJson(
      await cli([
        "meetings",
        "list",
        "--limit",
        "1",
        "--cursor",
        second.cursor ?? "",
        "--json",
      ])
    );
    expect(third.meetings[0]?.id).toBe("m1");
  });
  test("--since scans every unordered page and keeps meetings from 00:00 in the zone, newest first", async () => {
    const { cli, seen } = fake();
    const r = listJson(
      await cli(["meetings", "list", "--since", "2026-11-07", "--json"])
    );
    expect(r.meetings.map((m: { id: string }) => m.id)).toEqual([
      "m3",
      "m2",
      "m1",
    ]);
    expect(r).toMatchObject({ complete: true, cursor: null });
    expect(seen.length).toBe(3);
    expect(JSON.stringify(r)).not.toContain("storage.googleapis.com");
  });
  test("101 eligible meetings under --since: the first call is complete:false and its cursor returns the rest", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({
      createdAt: new Date(Date.UTC(2026, 10, 8, 0, i)).toISOString(),
      id: `x${String(i).padStart(3, "0")}`,
      name: "Synthetic",
    }));
    const { cli } = fake({
      status: (s) => {
        const u = new URL(s.url);
        if (u.pathname !== "/api/meetings") {
          // oxlint-disable-next-line unicorn/no-useless-undefined -- Use the fixture response for other routes.
          return undefined;
        }
        const page = Number(u.searchParams.get("cursor") ?? "0");
        const link =
          page < 2
            ? {
                link: `<https://circleback.ai/api/meetings?cursor=${page + 1}>; rel="next"`,
              }
            : undefined;
        // Unordered pages of 40, 40 and 21, plus one meeting before the cutoff.
        const body =
          page === 2
            ? [
                ...many.slice(80),
                { createdAt: "2026-10-01T00:00:00Z", id: "early" },
              ]
            : many.slice(page * 40, page * 40 + 40).toReversed();
        return Response.json(body, link ? { headers: link } : {});
      },
    });
    const first = listJson(
      await cli(["meetings", "list", "--since", "2026-11-07", "--json"])
    );
    expect([first.meetings.length, first.complete]).toEqual([100, false]);
    expect(first.meetings[0]?.id).toBe("x100");
    const rest = listJson(
      await cli([
        "meetings",
        "list",
        "--since",
        "2026-11-07",
        "--cursor",
        first.cursor ?? "",
        "--json",
      ])
    );
    expect(rest).toMatchObject({ complete: true, cursor: null });
    const all = [...first.meetings, ...rest.meetings].map(
      (m: { id: string }) => m.id
    );
    expect(new Set(all).size).toBe(101);
    expect(all.at(-1)).toBe("x000");
    // The cursor carries its date; a different --since is a usage error.
    const other = await cli([
      "meetings",
      "list",
      "--since",
      "2026-11-08",
      "--cursor",
      first.cursor ?? "",
      "--json",
    ]);
    expect(errorJson(other).code).toBe("usage");
    expect(
      listJson(
        await cli([
          "meetings",
          "list",
          "--cursor",
          first.cursor ?? "",
          "--json",
        ])
      ).meetings.length
    ).toBe(1);
  });
  test("429 waits Retry-After and retries; only GETs with the key are ever sent", async () => {
    let throttled = 0;
    const waits: number[] = [];
    const { cli, seen } = fake({
      status: (s) => {
        if (s.url.endsWith("/api/meetings")) {
          throttled += 1;
          if (throttled === 1) {
            return new Response("{}", {
              headers: { "retry-after": "2" },
              status: 429,
            });
          }
        }
        // oxlint-disable-next-line unicorn/no-useless-undefined -- Use the fixture response for other routes.
        return undefined;
      },
    });
    const r = await cli(["meetings", "list", "--json"], {
      sleep: async (ms) => {
        waits.push(ms);
        await Promise.resolve();
      },
    });
    expect(r.exitCode).toBe(0);
    expect(waits).toEqual([2000]);
    expect(seen.length).toBe(2);
    expect(
      seen.every(
        (s) =>
          s.method === "GET" &&
          s.headers.get("authorization") === `Bearer ${KEY}`
      )
    ).toBe(true);
  });
  test("--timezone overrides TZ for dates and the --since cutoff; an unknown zone is a usage error", async () => {
    const { cli } = fake();
    const r = await cli(["meetings", "list", "--timezone", "America/New_York"]);
    expect(r.stdout.split("\n")[0]).toBe(
      "m2  2026-11-08 05:00  31:00  Meeting m2  Ann Example, Bo Sample"
    );
    const since = listJson(
      await cli([
        "meetings",
        "list",
        "--since",
        "2026-11-06",
        "--timezone",
        "America/New_York",
        "--json",
      ])
    );
    expect(since.meetings.map((m: { id: string }) => m.id)).toEqual([
      "m3",
      "m2",
      "m1",
      "m0",
    ]);
    const utc = await cli(["meetings", "list"], {
      env: { CIRCLEBACK_API_KEY: KEY, TZ: ":UTC" },
    });
    expect(utc.stdout.split("\n")[0]).toContain("2026-11-08 10:00");
    const bad = await cli([
      "meetings",
      "list",
      "--timezone",
      "Mars/Olympus",
      "--json",
    ]);
    expect([bad.exitCode, errorJson(bad).code]).toEqual([2, "usage"]);
  });
  test("usage errors name the fix", async () => {
    const { cli } = fake();
    const r = await cli([
      "meetings",
      "list",
      "--since",
      "2026-02-30",
      "--json",
    ]);
    expect(r.exitCode).toBe(2);
    expect(errorJson(r)).toMatchObject({
      code: "usage",
      recovery: "circleback-cli --help",
    });
    const forged = await cli(["meetings", "list", "--cursor", "1", "--json"]);
    expect(errorJson(forged).code).toBe("usage");
    const unknown = await cli(["meetings", "delete", "--id", "m1"]);
    expect(unknown.stderr).toContain("error usage: Unknown command");
  });
});
