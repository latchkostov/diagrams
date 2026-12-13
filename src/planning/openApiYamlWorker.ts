import { OPEN_API_LIMITS } from "./openApiLimits";
import { failure } from "./openApiOperations";
import type { ReadOperations } from "./openApiWorker";
import { parseOpenApiYaml } from "./openApiYaml";

self.onmessage = async ({ data }: MessageEvent<ReadOperations>) => {
  try {
    const { file, existing } = data;
    self.postMessage(
      file.size > OPEN_API_LIMITS.bytes ? failure("tooLarge") : parseOpenApiYaml(await file.text(), existing),
    );
  } catch {
    self.postMessage(failure("read"));
  }
};
