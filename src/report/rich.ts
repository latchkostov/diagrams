import { isValidElement, type ReactNode } from "react";
import type { Inline } from "./document";

/**
 * A message with tags, as the report's own pieces: the panels wrap names in <bdi>, and every other tag there is only
 * for clicking. So the report can say a panel's sentence without a second version of it.
 */
export function richText(node: ReactNode): Inline[] {
  if (typeof node === "string" || typeof node === "number") return node === "" ? [] : [String(node)];
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap(richText);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const inner = richText(node.props.children);
  return node.type === "bdi" ? [{ name: inner.filter((part) => typeof part === "string").join("") }] : inner;
}
