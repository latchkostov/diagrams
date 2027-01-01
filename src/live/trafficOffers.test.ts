import { afterEach, expect, it, vi } from "vitest";
import { t } from "../i18n";
import * as toasts from "../interop/ui/toast";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { routingFixture } from "../lab/routingFixture";
import { lockEditor } from "../canvas/summary/lock";
import { createProjection } from "../canvas/summary/project";
import { stencils } from "../stencils/registry";
import { editorHarness } from "../test/editorHarness";
import { sendsAnything } from "./sending";
import { addSource, sendTraffic, trafficOffers } from "./trafficOffers";

afterEach(() => vi.restoreAllMocks());

const node = (id: string, stencil = "service.node", over: Partial<DiagramNode> = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  ...over,
});
const edges = (...pairs: string[]): DiagramEdge[] =>
  pairs.map((pair) => {
    const [from, to] = pair.split(">");
    return { id: pair, from, to };
  });
const diagram = (nodes: DiagramNode[], lines: string[] = [], over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "D",
  nodes,
  edges: edges(...lines),
  ...over,
});
const offers = (d: DiagramFile) => trafficOffers(d).map((o) => `${o.kind} ${o.id}`);

it("offers the entrance, and nothing once something sends", () => {
  expect(offers(diagram([node("web"), node("api"), node("db", "db.postgres")], ["web>api", "api>db"]))).toEqual([
    "into web",
  ]);
  expect(offers(diagram([node("user", "client.user"), node("web")], ["user>web"]))).toEqual([]);
});

it("offers three entrances at most", () => {
  const d = diagram(
    [..."abcde"].map((id) => node(id)).concat(node("z")),
    [..."abcde"].map((id) => `${id}>z`),
  );
  expect(offers(d)).toHaveLength(3);
});

it("has an offer where no entrance is clear: a cycle, one component, only a database", () => {
  expect(offers(diagram([node("a"), node("b")], ["a>b", "b>a"]))).not.toEqual([]);
  expect(offers(diagram([node("only")]))).toEqual(["into only"]);
  expect(offers(diagram([node("db", "db.postgres")]))).toEqual(["into db"]);
});

it("has none where nothing takes a message: an empty diagram, or only notes", () => {
  expect(offers(diagram([]))).toEqual([]);
  expect(
    offers(diagram([], [], { annotations: [{ id: "n", kind: "text", text: "Hello", x: 0, y: 0 }] } as never)),
  ).toEqual([]);
});

it("whatever the component is, a press has messages move, or there was nothing to press", () => {
  vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const still: string[] = [];
  let offered = 0;
  for (const { id } of stencils) {
    const h = editorHarness(diagram([node("only", id)]));
    const [offer] = trafficOffers(h.api.getDiagram());
    if (!offer) continue;
    offered++;
    sendTraffic(h.api, offer);
    const after = h.api.getDiagram();
    if (!sendsAnything(after) || trafficOffers(after).length) still.push(id);
  }
  expect(still).toEqual([]);
  expect(offered).toBeGreaterThan(100);
  for (const id of ["prometheus", "grafana", "generic.dns", "kafka.cluster"])
    expect(trafficOffers(diagram([node("only", id)])), id).toEqual([]);
});

it("finds the entrance behind something that takes no messages itself", () => {
  const d = diagram(
    [node("vault", "azure.key-vault"), node("web"), node("jobs"), node("db", "db.postgres")],
    [...["vault>web", "web>db", "jobs>db"]],
  );
  expect(offers(d)).toEqual(["into web", "into jobs"]);
});

it("says once why it can't while a boundary is collapsed, and changes nothing", () => {
  const said = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const groups = [{ id: "g", label: "G", x: 400, y: 0, width: 300, height: 200, collapsed: true as const }];
  const h = editorHarness(
    diagram([node("web"), node("in", "service.node", { x: 450, y: 50, group: "g" })], [], { groups }),
  );
  const before = h.api.getDiagram();
  const [offer] = trafficOffers(before);
  const project = createProjection();
  lockEditor(h.api, {
    summary: () => project(h.nodes(), h.edges(), new Set(["g"]))!,
    nodes: h.nodes,
    open: vi.fn(),
    expandAll: vi.fn(),
  });
  expect(sendTraffic(h.api, offer)).toBeNull();
  expect(said).toHaveBeenCalledOnce();
  expect(h.api.getDiagram()).toEqual(before);
});

it("starts a source whose rate is zero, before it adds another", () => {
  const quiet = node("user", "client.user", { props: { ratePerSec: 0 } });
  expect(offers(diagram([quiet, node("web")], ["user>web"]))).toEqual(["from user"]);
  // Not connected, it has nobody to send to.
  expect(offers(diagram([node("user", "client.user"), node("web")]))).toEqual(["into web"]);
});

it("names the boundary only where two components have the same name", () => {
  const d = diagram(
    [
      node("a", "service.node", { label: "API", group: "eu" }),
      node("b", "service.node", { label: "API", group: "us" }),
      node("c", "service.node", { label: "Jobs", group: "us" }),
    ],
    [],
    {
      groups: [
        { id: "eu", label: "Europe", x: 0, y: 0, width: 300, height: 200 },
        { id: "us", label: "America", x: 400, y: 0, width: 300, height: 200 },
      ],
    },
  );
  expect(trafficOffers(d).map((o) => [o.name, o.within])).toEqual([
    ["API", "Europe"],
    ["API", "America"],
    ["Jobs", undefined],
  ]);
});

it("adds a connected source at the default rate, which says it's an example, once however often it's pressed", () => {
  const said = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const h = editorHarness(
    diagram([node("web", "service.node", { label: "Web app" }), node("db", "db.postgres")], ["web>db"]),
  );
  const [offer] = trafficOffers(h.api.getDiagram());
  const id = sendTraffic(h.api, offer)!;
  expect(sendTraffic(h.api, offer)).toBeNull();
  const after = h.api.getDiagram();
  expect(after.nodes).toHaveLength(3);
  expect(after.nodes.find((n) => n.id === id)).toMatchObject({
    label: "Incoming traffic",
    sublabel: "Example rate",
    props: { ratePerSec: 2 },
  });
  expect(after.edges.at(-1)).toMatchObject({ from: id, to: "web" });
  expect(sendsAnything(after)).toBe(true);
  // And nothing about requests: nobody drew this one.
  expect(said).toHaveBeenCalledOnce();
  expect(said.mock.calls.at(-1)![0].replace(/[\u2068\u2069]/g, "")).toBe(
    "Added example traffic into Web app: 2 messages a second. Change the rate in its properties.",
  );
});

it("leaves the explanation of requests to the first one that someone draws", () => {
  const said = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const explained = () => said.mock.calls.filter(([text]) => text === t("chrome.requestTheCallerWaitsForAReply"));
  const h = editorHarness(diagram([node("web"), node("db", "db.postgres"), node("someone", "client.user")]));
  sendTraffic(h.api, trafficOffers(h.api.getDiagram())[0]);
  addSource(h.api, "db");
  expect(h.api.getDiagram().edges.map((e) => e.kind)).toEqual(["sync", "sync"]);
  expect(explained()).toEqual([]);
  h.api.connect("someone", "web");
  expect(explained()).toHaveLength(1);
});

it("gives a quiet source the default rate, and adds nothing", () => {
  vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const quiet = node("user", "client.user", { props: { ratePerSec: 0 } });
  const h = editorHarness(diagram([quiet, node("web")], ["user>web"]));
  expect(sendTraffic(h.api, trafficOffers(h.api.getDiagram())[0])).toBe("user");
  const after = h.api.getDiagram();
  expect(after.nodes).toHaveLength(2);
  expect(after.nodes[0].props).toMatchObject({ ratePerSec: 2 });
});

it("puts the source in front of the boundaries around the component, outside them", () => {
  vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const inside = (direction?: "TB") =>
    diagram([node("web", "service.node", { x: 200, y: 200, group: "pod" })], [], {
      direction,
      groups: [
        { id: "vpc", label: "VPC", x: 100, y: 100, width: 500, height: 400 },
        { id: "pod", label: "Pod", x: 150, y: 150, width: 300, height: 200, group: "vpc" },
      ],
    });
  for (const direction of [undefined, "TB"] as const) {
    const h = editorHarness(inside(direction));
    const id = sendTraffic(h.api, trafficOffers(h.api.getDiagram())[0]);
    const added = h.api.getDiagram().nodes.find((n) => n.id === id)!;
    expect(added.group).toBeUndefined();
    if (direction) expect(added.y + 72).toBeLessThanOrEqual(100);
    else expect(added.x + 220).toBeLessThanOrEqual(100);
  }
});

it("adds nothing and says no success when the editor refuses the card", () => {
  const d = routingFixture();
  // Another person deleted the connection while the gateway's table named it: every new card is refused.
  d.edges = d.edges.filter((e) => e.id !== "kong-orders");
  d.nodes = d.nodes.filter((n) => !["client.user", "client.browser", "client.mobile"].includes(n.stencil));
  const h = editorHarness(d);
  const before = [h.nodes(), h.edges()];
  const said = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const [offer] = trafficOffers(h.api.getDiagram());
  expect(offer.kind).toBe("into");
  expect(sendTraffic(h.api, offer)).toBeNull();
  expect([h.nodes(), h.edges()]).toEqual(before);
  for (const [words] of said.mock.calls) expect(words).not.toContain("Added example traffic");
});
