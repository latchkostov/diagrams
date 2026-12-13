// Keep both URLs literal for Vite. Only the selected worker loads its parser.
export function openApiWorkerFor(name: string): Worker {
  return /\.ya?ml$/iu.test(name)
    ? new Worker(new URL("./openApiYamlWorker.ts", import.meta.url), { type: "module", name: "openapi-yaml" })
    : new Worker(new URL("./openApiWorker.ts", import.meta.url), { type: "module", name: "openapi" });
}
