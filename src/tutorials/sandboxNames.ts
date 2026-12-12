import type { DiagramFile } from "../model/types";
import type { Tutorial } from "./types";

type Names = { lesson: string; read(): { diagram: DiagramFile; subjects: Record<string, string | undefined> } };
let current: Names | undefined;

/** The connected runner owns this binding, including across editor remounts. */
export function bindSandboxNames(names: Names): () => void {
  current = names;
  return () => {
    if (current === names) current = undefined;
  };
}

/** Refer to the stored name by identity; translating a lesson never renames its diagram. */
export function sandboxName(tutorial: Tutorial, kind: "node" | "simulation", id: string, fallback: string): string {
  if (current?.lesson !== tutorial.id) return fallback;
  const { diagram, subjects } = current.read();
  const name =
    kind === "node"
      ? diagram.nodes.find((node) => node.id === (subjects[id] ?? id))?.label
      : diagram.simulations?.find((simulation) => simulation.id === id)?.title;
  return name ?? fallback;
}
