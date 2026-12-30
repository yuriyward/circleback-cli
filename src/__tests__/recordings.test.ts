import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { errorJson, fake, receiptJson, RECORDING } from "./fixtures.ts";

describe("recording downloads", () => {
  test("recordings download streams the signed URL with no Authorization and never prints it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cb-rec-"));
    try {
      const { cli, seen } = fake();
      const r = await cli([
        "recordings",
        "download",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect(receiptJson(r)).toMatchObject({
        bytes: 11,
        complete: true,
        path: path.join(dir, "circleback-m1.mp4"),
        type: "video/mp4",
      });
      expect(r.stdout).not.toContain("X-Goog");
      const storage = seen.filter((s) =>
        s.url.startsWith("https://storage.googleapis.com/")
      );
      expect(storage.map((s) => s.url)).toEqual([RECORDING]);
      expect(storage[0]?.headers.has("authorization")).toBe(false);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
  test("a held-recording receipt from the proxy is returned and nothing is written", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cb-rec-"));
    try {
      const sha256 = "a".repeat(64);
      const proxy = fake({
        status: (s) =>
          s.url.includes("storage")
            ? Response.json(
                {
                  bytes: 1_610_612_736,
                  file: "f1.mp4",
                  name: "circleback-m1.mp4",
                  sha256,
                  type: "video/mp4",
                },
                {
                  headers: {
                    "content-type": "application/vnd.circleback-cli.held+json",
                  },
                }
              )
            : undefined,
      });
      const r = await proxy.cli([
        "recordings",
        "download",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect(receiptJson(r)).toMatchObject({
        bytes: 1_610_612_736,
        complete: true,
        file: "f1.mp4",
        held: true,
        name: "circleback-m1.mp4",
        path: null,
        sha256,
      });
      expect(await readdir(dir)).toEqual([]);
      const bad = fake({
        status: (s) =>
          s.url.includes("storage")
            ? new Response("{}", {
                headers: {
                  "content-type": "application/vnd.circleback-cli.held+json",
                },
              })
            : undefined,
      });
      const badResult = await bad.cli([
        "recordings",
        "download",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect(errorJson(badResult).code).toBe("protocol");
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
  test("an oversized or slow recording fails retryably and leaves no file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cb-rec-"));
    try {
      const big = fake({
        status: (s) =>
          s.url.includes("storage")
            ? Response.json(
                { error: { code: "recording_too_large" } },
                { status: 413 }
              )
            : undefined,
      });
      const r = await big.cli([
        "recordings",
        "download",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect([r.exitCode, errorJson(r).code]).toEqual([
        5,
        "recording_too_large",
      ]);
      const late = fake({
        status: (s) =>
          s.url.includes("storage")
            ? Response.json(
                { error: { code: "recording_timeout" } },
                { status: 504 }
              )
            : undefined,
      });
      const l = await late.cli([
        "recordings",
        "download",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect([l.exitCode, errorJson(l).code]).toEqual([5, "recording_timeout"]);
      const slow = fake({
        status: (s) =>
          s.url.includes("storage")
            ? new Response(
                new ReadableStream({
                  start: (c) => {
                    c.enqueue(new Uint8Array(3));
                    s.signal?.addEventListener("abort", () => {
                      c.error(s.signal?.reason);
                    });
                  },
                }),
                { headers: { "content-type": "video/mp4" } }
              )
            : undefined,
      });
      const t = await slow.cli(
        ["recordings", "download", "--id", "m1", "--out", dir, "--json"],
        { deadlineMs: 200 }
      );
      expect(errorJson(t).code).toBe("recording_timeout");
      const env = await slow.cli(
        ["recordings", "download", "--id", "m1", "--out", dir, "--json"],
        {
          deadlineMs: 60_000,
          env: { CIRCLEBACK_API_KEY: "k", CIRCLEBACK_RECORDING_TIMEOUT: "1" },
        }
      );
      expect(errorJson(env)).toMatchObject({
        code: "recording_timeout",
        message: "The recording did not finish within 1 s",
      });
      const wrong = await slow.cli(
        ["recordings", "download", "--id", "m1", "--json"],
        { env: { CIRCLEBACK_API_KEY: "k", CIRCLEBACK_RECORDING_TIMEOUT: "0" } }
      );
      expect(errorJson(wrong).code).toBe("usage");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
