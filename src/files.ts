import { constants } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import path from "node:path";

/** Writes beside the final name, then renames: a crash never leaves a short file under the final name. */
export const install = async (
  directory: string,
  name: string,
  write: (handle: Awaited<ReturnType<typeof open>>) => Promise<number>
) => {
  const filename = path.join(directory, name);
  const part = `${filename}.part`;
  await rm(part, { force: true });
  const handle = await open(
    part,
    // oxlint-disable-next-line eslint/no-bitwise -- open combines the operating system flags with bitwise OR.
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600
  );
  try {
    const bytes = await write(handle);
    await handle.close();
    await rename(part, filename);
    return { bytes, path: filename };
  } catch (error) {
    await handle.close().catch(() => {
      // Preserve the original failure if closing the partial file also fails.
    });
    await rm(part, { force: true });
    throw error;
  }
};
