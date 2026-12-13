import { parseOpenApiOperations, type OpenApiPreview } from "./openApiOperations";
import type { RouteMatch } from "../model/requestRouting";

export interface ReadOperations {
  file: File;
  existing: RouteMatch[];
}

// The file stays on this device. Only the supported matches and diagnostics
// cross back into the editor. Closing the preview terminates this worker.
self.onmessage = async ({ data }: MessageEvent<ReadOperations>) => {
  try {
    const json = await data.file.text();
    self.postMessage(parseOpenApiOperations(json, data.existing));
  } catch {
    self.postMessage({ operations: [], issues: [{ code: "read" }] } satisfies OpenApiPreview);
  }
};
