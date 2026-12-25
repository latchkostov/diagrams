// Reading files that hold anything: a custom property may be called "constructor", and a value may be of any shape.

/** What the record itself has under this name, never what every object inherits. */
export const own = <T>(record: Readonly<Record<string, T>>, key: unknown): T | undefined =>
  typeof key === "string" && Object.hasOwn(record, key) ? record[key] : undefined;

/** A value that should be an id or a name, as text whatever it is. (`String({ toString: "x" })` throws.) */
export const str = (v: unknown): string => (typeof v === "object" && v ? JSON.stringify(v) : String(v));
