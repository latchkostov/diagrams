import type { ImportOutcome } from "../formats";
import type { SourceFile } from "../infra/compose";
import { outcomeOf } from "../infra/pipeline";
import { readTraces } from "./graph";

/** Exported traces (OpenTelemetry, Jaeger, Tempo, Zipkin), one or several files as one diagram. */
export function importTraces(files: readonly SourceFile[]): ImportOutcome {
  const graph = readTraces(files);
  const outcome = outcomeOf("traces", graph);
  // All of it, also when only a part is drawn: an open diagram may be brought up to date with it (src/tracesUpdate).
  if (outcome.ok === true) outcome.traces = graph;
  return outcome;
}
