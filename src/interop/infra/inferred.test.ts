import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { reinferRelations } from "../../stencils/relations";
import type { ImportOutcome } from "../formats";
import { importCompose, importKubernetes, importTerraform } from "./pipeline";

// Which relationships an infrastructure import took from the stencils at their ends, and which the file states.

const drawn = (outcome: ImportOutcome) => {
  if (outcome.ok !== true) throw new Error(JSON.stringify(outcome));
  return outcome.diagram;
};
const origins = (outcome: ImportOutcome) =>
  Object.fromEntries(
    drawn(outcome).edges.map((e) => [`${e.from} → ${e.to}`, [e.relation ?? "flow", e.relationOrigin].join(" ").trim()]),
  );

const COMPOSE = `services:
  api:
    image: acme/api
    depends_on: [broker, migrations]
    environment:
      PAYMENTS_URL: http://payments:80
      AUTH_URL: http://keycloak:8080
      VAULT_URL: http://legacy-vault:8200
    secrets: [db_password]
  payments: { image: acme/payments }
  keycloak: { image: keycloak/keycloak }
  legacy-vault: { image: acme/legacy-vault }
  broker: { image: rabbitmq }
  migrations: { image: acme/migrations }
secrets:
  db_password: { file: ./x }
`;
const compose = () => importCompose([{ name: "docker-compose.yml", text: COMPOSE }]);

it("marks what the stencils gave, not what a Compose file states", () => {
  expect(origins(compose())).toMatchObject({
    "api → keycloak": "identity inferred",
    "api → legacy-vault": "secret inferred",
    // Stated: a secret of the service, and depends_on.
    "api → compose-secrets": "secret",
    "api → broker": "depends",
    "api → migrations": "depends",
    "api → payments": "flow",
  });
});

it("lets a connection follow when a wrong guess is corrected, and what was stated stay", () => {
  const { nodes, edges } = drawn(compose());
  const all = new Set(nodes.map((n) => n.id));
  const changes = reinferRelations(edges, () => "generic.service", all);
  expect(changes.map(({ id, to }) => [edges.find((e) => e.id === id)!.to, to])).toEqual(
    expect.arrayContaining([
      ["keycloak", "flow"],
      ["legacy-vault", "flow"],
    ]),
  );
  expect(changes).toHaveLength(2);
  // It is the Request then that it would have been.
  expect(edges.find((e) => e.to === "legacy-vault")!.kind).toBe("sync");
});

it("marks a Terraform reference", () => {
  const read = (name: string) => ({ name, text: readFileSync(`tests/fixtures/imports/terraform/${name}`, "utf8") });
  const aws = Object.values(origins(importTerraform([read("aws-plan.json")])));
  expect(aws).toContain("identity inferred");
  expect(aws).toContain("secret inferred");
  const azure = Object.values(origins(importTerraform([read("azure-state.json")])));
  expect([...aws, ...azure].filter((o) => /^(flow|depends) ./.test(o))).toEqual([]);
});

it("keeps what a Kubernetes manifest states", () => {
  const text = `apiVersion: v1
kind: ConfigMap
metadata: { name: settings }
data: { LEVEL: debug }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: api }
spec:
  template:
    spec:
      containers:
        - name: api
          image: acme/api
          envFrom: [{ configMapRef: { name: settings } }]
          env: [{ name: VAULT_ADDR, value: "http://vault:8200" }]
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: vault, labels: { app: vault } }
spec:
  selector: { matchLabels: { app: vault } }
  template:
    metadata: { labels: { app: vault } }
    spec: { containers: [{ name: vault, image: hashicorp/vault }] }
---
apiVersion: v1
kind: Service
metadata: { name: vault }
spec: { selector: { app: vault }, ports: [{ port: 8200 }] }
`;
  const found = origins(importKubernetes([{ name: "app.yaml", text }]));
  expect(Object.values(found).sort()).toEqual(["config", "secret inferred"]);
});

const resources = (...list: { type: string; name: string; values: object }[]) =>
  origins(
    importTerraform([
      {
        name: "state.json",
        text: JSON.stringify({
          format_version: "1.0",
          terraform_version: "1.9.5",
          values: {
            root_module: {
              resources: list.map((r) => ({
                address: `${r.type}.${r.name}`,
                mode: "managed",
                provider_name: "registry.terraform.io/hashicorp/x",
                sensitive_values: {},
                ...r,
              })),
            },
          },
        }),
      },
    ]),
  );

it("keeps the identity a Terraform state names, and what an access policy grants", () => {
  const role = (name: string) => ({
    type: "aws_iam_role",
    name,
    values: { name, arn: `arn:aws:iam::123456789012:role/${name}` },
  });
  expect(
    Object.values(
      resources(role("billing"), {
        type: "aws_lambda_function",
        name: "billing",
        values: { function_name: "billing-fn", role: "arn:aws:iam::123456789012:role/billing" },
      }),
    ),
  ).toEqual(["identity"]);
  const group = "/subscriptions/s/resourceGroups/g/providers";
  const identity = `${group}/Microsoft.ManagedIdentity/userAssignedIdentities/billing-id`;
  const vault = `${group}/Microsoft.KeyVault/vaults/shared`;
  const found = resources(
    {
      type: "azurerm_user_assigned_identity",
      name: "billing",
      values: { name: "billing-id", id: identity, principal_id: "11111111-1111-1111-1111-111111111111" },
    },
    { type: "azurerm_key_vault", name: "shared", values: { name: "shared", id: vault } },
    {
      type: "azurerm_linux_function_app",
      name: "billing",
      values: { name: "billing-app", identity: [{ type: "UserAssigned", identity_ids: [identity] }] },
    },
    {
      type: "azurerm_key_vault_access_policy",
      name: "billing",
      values: { key_vault_id: vault, object_id: "11111111-1111-1111-1111-111111111111" },
    },
  );
  expect(Object.values(found).sort()).toEqual(["identity", "secret"]);
});
