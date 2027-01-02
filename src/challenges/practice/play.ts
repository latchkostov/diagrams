import type { DiagramFile } from "../../model/types";
import { playSealed, type Played, type PlayOptions } from "../sealed";
import { practiceRun, sparedBy, type PracticeFault } from "./run";

/** A practice as a person sees it: nothing lost is marked, and no component is blamed for what never reached it. */
export const playPractice = (diagram: DiagramFile, fault?: PracticeFault, options?: PlayOptions): Promise<Played> =>
  playSealed(diagram, practiceRun(diagram, fault), { ...options, losses: false, spared: sparedBy(diagram, fault) });
