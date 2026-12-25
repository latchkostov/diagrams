import type { SimRole } from "./types";
import { stencilRole } from "../stencils/roles";
import { familyOf } from "../stencils/profileFamilies";

/** Whether a component runs your code, so that a new version of it can go out: not another company's model, nor a whole
 * cluster. The rest is in ./deploy.ts, which loads when a version does go out. */
export const deployable = (stencil: string, role: SimRole | undefined = stencilRole(stencil)): boolean =>
  role === "processor" && familyOf(stencil) !== "model-api" && !["azure.aks", "gcp.gke"].includes(stencil);
