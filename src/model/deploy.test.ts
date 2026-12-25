import { expect, it } from "vitest";
import { stencils } from "../stencils/registry";
import { deployKind, deployStrategies, newDeployment } from "./deploy";

it("deploys what runs your code, and nothing else", () => {
  const kinds = Object.fromEntries(stencils.map((s) => [s.id, deployKind(s.id)]));
  for (const id of ["generic.service", "aws.ecs", "k8s.deployment", "flink", "generic.saga"])
    expect(kinds[id], id).toBe("instances");
  for (const id of ["aws.lambda", "azure.functions", "cloudflare.workers", "aws.step-functions", "vercel"])
    expect(kinds[id], id).toBe("traffic");
  // Other companies' models, whole clusters, and what you configure rather than deploy.
  for (const id of ["openai", "aws.bedrock", "azure.aks", "gcp.gke", "generic.database", "aws.sqs", "client.browser"])
    expect(kinds[id], id).toBeUndefined();
});

it("starts from a version that goes wrong and is caught", () => {
  expect(newDeployment("api", "generic.service")).toMatchObject({ strategy: "rolling", rate: 0.5, rollbackAt: 5 });
  // Nothing to replace there, so the first choice is one that means something.
  expect(newDeployment("fn", "aws.lambda").strategy).toBe("canary");
  expect(deployStrategies("aws.lambda")).toEqual(["canary", "all-at-once"]);
});
