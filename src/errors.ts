import { lookup } from "./lookup.ts";

const EXITS = {
  not_ready: 5,
  recording_timeout: 5,
  recording_too_large: 5,
  throttled: 5,
  unauthorized: 4,
  usage: 2,
};

interface ErrorDetails {
  status: number;
  upstream?: string;
}

/** One stable code per failure; recovery describes the next step when available. */
export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly recovery: string | undefined;
  readonly details: ErrorDetails | undefined;
  constructor(
    code: string,
    message: string,
    options: {
      exitCode?: number;
      recovery?: string | undefined;
      details?: ErrorDetails;
    } = {}
    // oxlint-disable-next-line unicorn/custom-error-definition -- Keep the standard Error name.
  ) {
    super(message);
    this.code = code;
    this.exitCode = options.exitCode ?? lookup(EXITS, code) ?? 1;
    this.recovery = options.recovery;
    this.details = options.details;
  }
}
export const usage = (message: string, recovery = "circleback-cli --help") =>
  new CliError("usage", message, { recovery });
