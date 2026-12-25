import type { ImportOutcome } from "../formats";
import type { SourceFile } from "../infra/compose";
import { outcomeOf } from "../infra/pipeline";
import { readTraces } from "./graph";

/** Exported traces (OpenTelemetry, Jaeger, Tempo, Zipkin), one or several files as one diagram. */
export const importTraces = (files: readonly SourceFile[]): ImportOutcome => outcomeOf("traces", readTraces(files));
