import type { Finding } from "../../checks/types";
import type { FilterInside } from "./findingSelection";

export const firstSentence = (message: string) => message.match(/^.*?(?:[.!?](?:\s|$)|[。！？؟۔।])/u)?.[0] ?? message;

/** Numbers belong to the complete list, so filtering never changes a finding's identity. */
export function findingOrder(findings: readonly Finding[]) {
  return [
    ...findings.filter((finding) => finding.severity === "warning"),
    ...findings.filter((finding) => finding.severity === "suggestion"),
  ];
}
/** The findings a filter leaves: about one element, or about anything inside what was clicked. */
export const filteredFindings = <F extends Finding>(
  findings: readonly F[],
  element: string | null,
  inside?: FilterInside,
) =>
  element ? findings.filter((f) => f.elements.some((id) => (inside ? inside.ids.has(id) : id === element))) : findings;
export function selectedFinding(
  findings: readonly Finding[],
  finding: string | null,
  element: string | null,
  inside?: FilterInside,
) {
  const visible = filteredFindings(findings, element, inside);
  return visible.find((f) => f.id === finding) ?? visible[0];
}
export function findingTag(
  findings: readonly Finding[],
  selected: string | null,
  numbers: ReadonlyMap<string, number>,
) {
  const finding = findings.find((f) => f.id === selected);
  const chosen = finding ? { id: finding.id, number: numbers.get(finding.id)!, title: finding.title } : undefined;
  return { selected: chosen, count: findings.length - (chosen ? 1 : 0) };
}
