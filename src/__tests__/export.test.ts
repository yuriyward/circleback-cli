import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { errorJson, fake, receiptJson } from "./fixtures.ts";

describe("meeting exports", () => {
  test("meetings export writes circleback-<id>.md in the manual-export shape", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cb-export-"));
    try {
      const { cli } = fake();
      const r = receiptJson(
        await cli(["meetings", "export", "--id", "m1", "--out", dir, "--json"])
      );
      expect(r).toMatchObject({
        complete: true,
        id: "m1",
        path: path.join(dir, "circleback-m1.md"),
      });
      expect(await readFile(path.join(dir, "circleback-m1.md"), "utf-8")).toBe(
        [
          "# Meeting m1",
          "**Date**: Saturday, November 7, 2026 at 12:00 AM",
          "**Duration**: 31:00",
          "**People**: Ann Example, Bo Sample",
          "**Circleback**: m1",
          "",
          "## Notes",
          "#### Overview\n* Talked about the plan",
          "",
          "## Action items",
          "- Draft (Ann Example): Send the draft by Friday",
          "",
          "## Transcript",
          "[0:00] **Ann Example**: Where do you live now?",
          "[1:02:05] **Bo Sample**: Krakow.",
          "",
        ].join("\n")
      );
      expect(await readdir(dir)).toEqual(["circleback-m1.md"]);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
  test("an empty transcript is not_ready (exit 5) and writes nothing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cb-export-"));
    try {
      const { cli } = fake({ transcript: [] });
      const r = await cli([
        "meetings",
        "export",
        "--id",
        "m1",
        "--out",
        dir,
        "--json",
      ]);
      expect(r.exitCode).toBe(5);
      expect(errorJson(r).code).toBe("not_ready");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
