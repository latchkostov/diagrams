import { afterEach, expect, it, vi } from "vitest";
import { OPEN_API_LIMITS } from "./openApiLimits";
import { openApiWorkerFor } from "./openApiReader";
import type { ReadOperations } from "./openApiWorker";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["api.yaml", "openapi-yaml"],
  ["api.YmL", "openapi-yaml"],
  ["api.yaml.json", "openapi"],
  ["api", "openapi"],
])("selects exactly one worker for %s", (name, expected) => {
  const worker = vi.fn(
    class {
      terminate = vi.fn();
    },
  );
  vi.stubGlobal("Worker", worker);
  openApiWorkerFor(name);
  expect(worker).toHaveBeenCalledExactlyOnceWith(expect.anything(), { type: "module", name: expected });
});

it("rejects large files before reading and posts only previews or fixed diagnostics", async () => {
  const postMessage = vi.fn();
  vi.stubGlobal("self", { postMessage });
  await import("./openApiYamlWorker");
  const file = new File(["openapi: 3.1.0\npaths: {/live: {get: {}}}"], "api.yaml");
  const text = vi.spyOn(file, "text").mockRejectedValueOnce(new Error("private"));
  const read = async (size: number) => {
    Object.defineProperty(file, "size", { value: size, configurable: true });
    const data: ReadOperations = { file, existing: [{ path: { kind: "exact", value: "/live" } }] };
    await self.onmessage!(new MessageEvent("message", { data }));
  };
  await read(OPEN_API_LIMITS.bytes + 1);
  expect(text).not.toHaveBeenCalled();
  await read(OPEN_API_LIMITS.bytes);
  await read(20);
  expect(postMessage.mock.calls).toEqual([
    [{ operations: [], issues: [{ code: "tooLarge" }] }],
    [{ operations: [], issues: [{ code: "read" }] }],
    [{ operations: [], issues: [{ code: "duplicate", path: "/live", method: "GET" }] }],
  ]);
});
