import type { PathMatch } from "./requestRouting";

// Compile once per rule, outside the pairwise priority check. A template
// parameter matches exactly one nonempty segment, whatever its name.
export function pathPattern(path?: PathMatch) {
  return path && { ...path, segments: path.value.split("/"), literal: path.value.split("{", 1)[0] };
}

type Pattern = ReturnType<typeof pathPattern>;
export function coversPath(outer: Pattern, inner: Pattern): boolean {
  if (!outer) return true;
  if (!inner) return false;
  if (outer.kind === "prefix") return inner.literal.startsWith(outer.value);
  if (inner.kind === "prefix") return false;
  if (outer.kind === "exact") return outer.value === inner.value;
  return (
    outer.segments.length === inner.segments.length &&
    outer.segments.every((part, i) => (part.startsWith("{") ? inner.segments[i] !== "" : part === inner.segments[i]))
  );
}
