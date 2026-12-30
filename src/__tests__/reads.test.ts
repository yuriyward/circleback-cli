import { describe, expect, test } from "bun:test";

import { errorJson, fake, parse } from "./fixtures.ts";

interface PrivateMeeting {
  meeting: {
    privateNotes: string | null;
    hasRecording: boolean;
  };
}

describe("reads", () => {
  test("meetings read hides private notes unless --private and never prints the recording link", async () => {
    const { cli } = fake();
    const r = await cli(["meetings", "read", "--id", "m1"]);
    expect(r.stdout).toContain("## Notes\n#### Overview");
    expect(r.stdout).toContain(
      "- Draft (Ann Example): Send the draft by Friday"
    );
    expect(r.stdout).not.toContain("secret aside");
    expect(r.stdout).not.toContain("googleapis");
    const result = await cli([
      "meetings",
      "read",
      "--id",
      "m1",
      "--private",
      "--json",
    ]);
    const priv = parse<PrivateMeeting>(result.stdout);
    expect(priv.meeting.privateNotes).toBe("secret aside");
    expect(priv.meeting.hasRecording).toBe(true);
    expect(JSON.stringify(priv)).not.toContain("X-Goog");
  });
  test("transcripts read prints [m:ss] and [h:mm:ss] speaker lines", async () => {
    const { cli } = fake();
    const result = await cli(["transcripts", "read", "--id", "m1"]);
    expect(result.stdout).toBe(
      "[0:00] **Ann Example**: Where do you live now?\n[1:02:05] **Bo Sample**: Krakow.\n"
    );
  });
  test("without a key the error names how to get one", async () => {
    const { cli } = fake();
    const r = await cli(["meetings", "list", "--json"], { env: {} });
    expect(errorJson(r)).toMatchObject({ code: "auth_missing" });
    expect(errorJson(r).recovery).toContain("CIRCLEBACK_API_KEY");
  });
  test("a missing meeting is not_found with the list command", async () => {
    const { cli } = fake();
    const r = await cli(["meetings", "read", "--id", "nope", "--json"]);
    expect(errorJson(r)).toMatchObject({
      code: "not_found",
      recovery: "circleback-cli meetings list",
    });
  });
});
