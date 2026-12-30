// These checks narrow individual JSON fields at the wire boundary.
export const isText = (value: unknown): value is string =>
  typeof value === "string";

export const isNumber = (value: unknown): value is number =>
  typeof value === "number";

interface JsonObject {
  // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Callers narrow only the fields they consume from JSON.
  [field: string]: unknown;
}
export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null;

export const isList = (value: unknown): value is unknown[] =>
  Array.isArray(value);
