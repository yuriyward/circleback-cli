import type { Circleback, Meeting, Segment } from "./api.ts";
import { allowOnly, meetingId } from "./args.ts";
import type { Parsed } from "./args.ts";
import { CliError } from "./errors.ts";
import { install } from "./files.ts";
import {
  actionLines,
  attendeeLabels,
  longDate,
  markdown,
  people,
  transcriptLines,
} from "./format.ts";
import { isNumber, isText } from "./wire.ts";

export interface Output {
  json: object;
  text: string;
}

export const summary = (m: Meeting) => ({
  attendees: attendeeLabels(m),
  createdAt: m.createdAt ?? null,
  duration: isNumber(m.duration) ? Math.round(m.duration) : null,
  hasRecording: isText(m.recordingUrl) && m.recordingUrl.length > 0,
  id: m.id,
  name: m.name ?? null,
});
export const meetingsRead = async (
  api: Circleback,
  zone: string,
  parsed: Parsed
): Promise<Output> => {
  allowOnly(parsed, ["id", "private"]);
  const m = await api.meeting(meetingId(parsed));
  const priv = parsed.bools.has("private");
  const actions = actionLines(m);
  const text = [
    `# ${m.name ?? "(untitled)"}`,
    `Date: ${longDate(zone, m.createdAt)} (${zone})`,
    `Duration: ${summary(m).duration ?? "?"} s`,
    `People: ${people(m)}`,
    `Recording: ${summary(m).hasRecording ? `yes (circleback-cli recordings download --id ${m.id})` : "no"}`,
    "",
    "## Notes",
    (m.notes ?? "").trim(),
    ...(priv ? ["", "## Private notes", (m.privateNotes ?? "").trim()] : []),
    "",
    "## Action items",
    ...(actions.length ? actions : ["(none)"]),
  ];
  const privateNotes: Pick<Meeting, "privateNotes"> = {};
  if (priv) {
    privateNotes.privateNotes = m.privateNotes ?? null;
  }
  return {
    json: {
      meeting: {
        ...summary(m),
        actionItems: (m.actionItems ?? []).map((a) => {
          const hasAssignee = Boolean(a?.assignee);
          return {
            assignee: hasAssignee
              ? {
                  email: a?.assignee?.email ?? null,
                  name: a?.assignee?.name ?? null,
                }
              : null,
            description: a?.description ?? null,
            status: a?.status ?? null,
            title: a?.title ?? null,
          };
        }),
        attendees: (m.attendees ?? []).map((a) => ({
          email: a?.email ?? null,
          name: a?.name ?? null,
        })),
        notes: m.notes ?? null,
        ...privateNotes,
      },
    },
    text: `${text.join("\n")}\n`,
  };
};
/** Readiness (ADR-0002): an empty transcript is not ready; nothing is written. */
const readyTranscript = async (
  api: Circleback,
  id: string
): Promise<Segment[]> => {
  const segments = await api.transcript(id);
  if (!segments.length) {
    throw new CliError("not_ready", `Meeting ${id} has no transcript yet`, {
      recovery: `run the same command later`,
    });
  }
  return segments;
};
export const transcriptsRead = async (
  api: Circleback,
  parsed: Parsed
): Promise<Output> => {
  allowOnly(parsed, ["id"]);
  const id = meetingId(parsed);
  const segments = await readyTranscript(api, id);
  return {
    json: {
      id,
      segments: segments.map((s) => ({
        speaker: s.speaker ?? null,
        text: s.text ?? null,
        timestamp: s.timestamp ?? null,
      })),
    },
    text: `${transcriptLines(segments).join("\n")}\n`,
  };
};
export const meetingsExport = async (
  api: Circleback,
  zone: string,
  parsed: Parsed
): Promise<Output> => {
  allowOnly(parsed, ["id", "out"]);
  const id = meetingId(parsed);
  const meeting = await api.meeting(id);
  const segments = await readyTranscript(api, id);
  const data = Buffer.from(markdown(zone, meeting, segments));
  const { bytes, path } = await install(
    parsed.flags.get("out") ?? ".",
    `circleback-${id}.md`,
    async (h) => {
      await h.writeFile(data);
      return data.length;
    }
  );
  const receipt = { bytes, complete: true, id, path };
  return { json: receipt, text: `${JSON.stringify(receipt)}\n` };
};
