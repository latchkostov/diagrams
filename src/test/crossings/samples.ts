// What the crossings are measured on: every shipped example, made-up diagrams of 10 to 300 components, and made-up
// Compose files and traces. All deterministic.
import type { DiagramFile, DiagramNode } from "../../model/types";
import { prng } from "../../lab/generators";

const shipped = import.meta.glob<DiagramFile>("../../examples/*.json", { eager: true, import: "default" });
export const examples: [string, DiagramFile][] = Object.entries(shipped)
  .map(([path, d]): [string, DiagramFile] => [path.split("/").at(-1)!.replace(".json", ""), d])
  .sort(([a], [b]) => (a < b ? -1 : 1));

export const SIZES = [10, 25, 50, 100, 200, 300] as const;

/**
 * A system someone might draw: parts (boundaries) in rows and columns, each a small grid of components, mostly
 * wired to the next part, a few hubs, and one line in six a dependency.
 */
export function randomDiagram(count: number, seed: number, direction: "LR" | "TB" = "LR"): DiagramFile {
  const rand = prng(seed * 7919 + count);
  const pick = (n: number) => Math.floor(rand() * n);
  const parts = Math.max(2, Math.round(count / 7));
  const across = Math.max(2, Math.ceil(Math.sqrt(parts * 1.4)));
  const nodes: DiagramNode[] = [];
  const members: string[][] = Array.from({ length: parts }, () => []);
  for (let i = 0; i < count; i++) {
    // Some parts are bigger than others.
    const part = i < parts ? i : Math.min(pick(parts), pick(parts));
    const slot = members[part].length;
    const [col, row] = [part % across, Math.floor(part / across)];
    const [x, y] = [col * 860 + (slot % 2) * 330 + 40, row * 1900 + Math.floor(slot / 2) * 120 + 60];
    nodes.push({
      id: `n${i}`,
      stencil: ["service.node", "postgres", "kafka.topic", "redis.cache", "aws.lambda"][pick(5)],
      label: `Component ${i}`,
      group: `p${part}`,
      ...(direction === "LR" ? { x, y } : { x: Math.round(y * 2.2), y: Math.round(x * 0.55) }),
    });
    members[part].push(`n${i}`);
  }
  const seen = new Set<string>();
  const edges: DiagramFile["edges"] = [];
  const hubs = [pick(count), pick(count)];
  for (let i = 0; edges.length < Math.round(count * 1.35) && i < count * 20; i++) {
    const a = pick(count);
    const part = Number(nodes[a].group!.slice(1));
    const r = rand();
    const near = members[r < 0.4 ? part : r < 0.85 ? Math.min(parts - 1, part + 1 + pick(2)) : pick(parts)];
    const b = rand() < 0.08 ? hubs[pick(2)] : Number(near[pick(near.length)].slice(1));
    if (a === b || seen.has(`${a}>${b}`)) continue;
    seen.add(`${a}>${b}`);
    const kind = rand();
    edges.push({
      id: `e${edges.length}`,
      from: `n${a}`,
      to: `n${b}`,
      kind: kind < 0.5 ? "sync" : "async",
      ...(kind > 0.84 ? { relation: "depends" as const } : {}),
      ...(rand() < 0.3 ? { label: `Event ${edges.length}` } : {}),
    });
  }
  const groups = members.flatMap((ids, part) => {
    const own = nodes.filter((n) => ids.includes(n.id));
    const [x, y] = [Math.min(...own.map((n) => n.x)) - 40, Math.min(...own.map((n) => n.y)) - 56];
    return {
      id: `p${part}`,
      label: `Part ${part}`,
      tone: "neutral" as const,
      x,
      y,
      width: Math.max(...own.map((n) => n.x)) + 260 - x,
      height: Math.max(...own.map((n) => n.y)) + 132 - y,
    };
  });
  return { format: "diagrams/v1", title: `${count} components, seed ${seed}`, direction, groups, nodes, edges };
}

/** A made-up shop as a Compose file, `count` services on `networks` networks. */
export function composeFile(count: number, seed: number): string {
  const rand = prng(seed * 131 + count);
  const images = ["postgres:16", "redis:7", "rabbitmq:3", "shop/api:1", "shop/worker:1", "shop/web:1", "nginx:1"];
  const name = (i: number) => `svc-${i}`;
  const services = Array.from({ length: count }, (_, i) => {
    const uses = new Set<number>();
    if (i + 1 < count)
      for (let k = 0; k < 1 + Math.floor(rand() * 3); k++)
        uses.add(i + 1 + Math.floor(rand() * Math.min(9, count - i - 1)));
    const on = [...uses].map(name);
    return [
      `  ${name(i)}:`,
      `    image: ${images[i % images.length]}`,
      `    networks: [net${Math.floor((i / count) * Math.ceil(count / 8))}]`,
      ...(on.length ? ["    environment:", ...on.map((u, k) => `      UPSTREAM_${k}_URL: http://${u}:8080`)] : []),
      ...(on.length ? [`    depends_on: [${on.join(", ")}]`] : []),
    ].join("\n");
  });
  const nets = Array.from({ length: Math.ceil(count / 8) }, (_, i) => `  net${i}: {}`);
  return ["services:", ...services, "networks:", ...nets].join("\n") + "\n";
}

/** Zipkin traces of `count` services calling each other. */
export function traceFile(count: number, seed: number): string {
  const rand = prng(seed * 977 + count);
  const words = ["cart", "stock", "price", "search", "mail", "tax", "ship", "review", "login", "media"];
  const name = (i: number) => `${words[i % words.length]}-${"abcdefgh"[Math.floor(i / words.length)]}`;
  const calls: [number, number][] = [];
  for (let i = 1; i < count; i++) calls.push([Math.floor(rand() * Math.min(i, Math.ceil(count / 3))), i]);
  for (let i = 0; i < count; i++) {
    const a = Math.floor(rand() * (count - 1));
    calls.push([a, a + 1 + Math.floor(rand() * (count - a - 1))]);
  }
  const spans: unknown[] = [];
  const hex = (n: number, w = 16) => n.toString(16).padStart(w, "0");
  let id = 1;
  calls.forEach(([a, b], c) => {
    const trace = hex(c + 1, 32);
    const at = 1_790_000_000_000_000 + c * 1000;
    const root = hex(id++);
    const client = hex(id++);
    spans.push(
      {
        traceId: trace,
        id: root,
        name: "get /a",
        kind: "SERVER",
        timestamp: at,
        duration: 900,
        localEndpoint: { serviceName: name(a) },
      },
      {
        traceId: trace,
        id: client,
        parentId: root,
        name: "get",
        kind: "CLIENT",
        timestamp: at + 10,
        duration: 500,
        localEndpoint: { serviceName: name(a) },
      },
      {
        traceId: trace,
        id: hex(id++),
        parentId: client,
        name: "get /b",
        kind: "SERVER",
        timestamp: at + 20,
        duration: 400,
        localEndpoint: { serviceName: name(b) },
      },
    );
  });
  return JSON.stringify(spans);
}
