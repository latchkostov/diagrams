import type { SimRole } from "./types";
import { stencilRole } from "../stencils/roles";
import { baseStencilId } from "../stencils/vendorParents";

/** Processors whose versions aren't yours to roll out: other companies' models, and whole clusters. */
const NOT_YOURS = new Set([
  "openai",
  "anthropic.claude",
  "generic.llm",
  "generic.ml-model",
  "google.gemini",
  "aws.bedrock",
  "mistral.api",
  "azure.aks",
  "gcp.gke",
]);

/** Whether a component runs your code, so that a new version of it can go out. The rest is in ./deploy.ts, which loads
 * when one does. */
export const deployable = (stencil: string, role: SimRole | undefined = stencilRole(stencil)): boolean =>
  role === "processor" && !NOT_YOURS.has(stencil) && !NOT_YOURS.has(baseStencilId(stencil));
