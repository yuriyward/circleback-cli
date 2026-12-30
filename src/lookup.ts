// Use ordinary property lookup for the CLI's string-keyed tables.
export const lookup = <T>(
  table: Readonly<Record<string, T>>,
  key: string
): T | undefined => table[key];
