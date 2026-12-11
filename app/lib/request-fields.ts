/**
 * Which fields of an agent's JSON request the shop doesn't know. An agent that guesses a field
 * (a test flag like `test_run` or `"mode": "test"`, say) must hear that it was not read: a guessed
 * test flag that is silently ignored, next to a real payment credential, is a real charge.
 */

/** What a request may hold: an object with these fields, a list of one shape, or anything. */
export type FieldShape =
  | { kind: "object"; fields: Readonly<Record<string, FieldShape>> }
  | { kind: "list"; of: FieldShape }
  | { kind: "any" };

export const fieldsOf = (fields: Record<string, FieldShape>): FieldShape => ({ kind: "object", fields });
export const listOf = (of: FieldShape): FieldShape => ({ kind: "list", of });
export const anyValue: FieldShape = { kind: "any" };

/**
 * Where each unknown field sits (like `test_run` or `items[0].colour`), in the order written.
 * Only names are checked: a known field with a value of the wrong kind is left to the request's
 * own checks.
 */
export function unknownFields(value: unknown, shape: FieldShape, at = ""): string[] {
  if (shape.kind === "any") return [];
  if (shape.kind === "list") {
    return Array.isArray(value) ? value.flatMap((entry, i) => unknownFields(entry, shape.of, `${at}[${i}]`)) : [];
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value).flatMap((name) => {
    const path = at ? `${at}.${name}` : name;
    // Own fields only, so names like "constructor" or "__proto__" count as unknown.
    const inner = Object.prototype.hasOwnProperty.call(shape.fields, name) ? shape.fields[name] : undefined;
    return inner ? unknownFields((value as Record<string, unknown>)[name], inner, path) : [path];
  });
}

/** The unknown fields, quoted and kept short, for an error message: `"test_run", "mode"`. */
export function quoteFields(paths: string[], max = 10): string {
  const shown = paths.slice(0, max).map((path) => JSON.stringify(path.slice(0, 60)));
  return paths.length > max ? `${shown.join(", ")} and ${paths.length - max} more` : shown.join(", ");
}
