export function isAppSource(file: string): boolean;
export function analyse(
  file: string,
  code: string,
): {
  functions: { lines: [number, number]; parent: number }[];
  statements: { kind: string; lines: [number, number]; names: string[] }[];
};
