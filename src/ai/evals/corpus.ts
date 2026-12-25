import type { DiagramOp } from "../index";
export interface ExpectedGraph {
  /**
   * `accept`: other stencils a model may fairly pick for the words of the request (a stencil id,
   * `role:<sim role>` or `category:<category>`). The ops below pin one; a model reading the description
   * doesn't have to. Only the on-device evals use it (checkGraph with labels "any").
   */
  nodes: { label: string; stencil: string; accept?: string[] }[];
  edges: [string, string][];
  /** The labels of the boundaries shown as one card. */
  collapsed?: string[];
}
export interface EvalTurn {
  ops: DiagramOp[];
  expected: ExpectedGraph;
}
export interface DiagramEval {
  description: string;
  turns: EvalTurn[];
}

// Descriptions are reusable prompts; ops record the semantic extraction expected from a frontend.
// A fourth element on a node lists what else a model may fairly pick (see ExpectedGraph.accept).
const flows: [string, [string, string, string, string[]?][]][] = [
  [
    "Kafka topic orders.created consumed by a .NET consumer billing-worker which writes to Postgres",
    [
      ["Kafka topic", "orders.created", "kafka.topic"],
      [".NET consumer", "billing-worker", "service.dotnet"],
      ["Postgres", "billing-db", "postgres"],
    ],
  ],
  [
    "Azure App Configuration resolves secrets through Key Vault",
    [
      ["Azure App Configuration", "App Configuration", "azure.app-config"],
      ["Key Vault", "Secrets", "azure.key-vault"],
    ],
  ],
  [
    "A browser calls a Node.js API",
    [
      ["browser", "Web", "client.browser"],
      ["Node.js", "API", "service.node"],
    ],
  ],
  [
    "A Python job writes to pg",
    [
      ["Python service", "Indexer", "service.python"],
      ["pg", "Index", "postgres"],
    ],
  ],
  [
    "Java consumes a Kafka topic",
    [
      ["Kafka topic", "Events", "kafka.topic"],
      ["Java", "Worker", "service.java"],
    ],
  ],
  [
    "An Azure function consumes a Service Bus queue",
    [
      ["Service Bus queue", "Jobs", "azure.service-bus.queue"],
      ["Azure Functions", "Job runner", "azure.functions"],
    ],
  ],
  [
    "SQS invokes Lambda",
    [
      ["SQS", "Inbox", "aws.sqs"],
      ["Lambda", "Handler", "aws.lambda"],
    ],
  ],
  [
    "SNS fans out toward SQS",
    [
      ["SNS", "Notifications", "aws.sns"],
      ["SQS", "Mail queue", "aws.sqs"],
    ],
  ],
  [
    "Kinesis feeds a processor",
    [
      ["Kinesis", "Stream", "aws.kinesis"],
      // "a processor" names no technology: any processor passes (the ops pin Go).
      ["service.go", "Processor", "service.go", ["role:processor"]],
    ],
  ],
  [
    "PubSub feeds Python",
    [
      ["gcp.pubsub", "Bus", "gcp.pubsub"],
      ["Python", "Consumer", "service.python"],
    ],
  ],
  [
    "A .NET API stores documents in MongoDB",
    [
      [".NET", "API", "service.dotnet"],
      ["MongoDB", "Documents", "mongodb"],
    ],
  ],
  [
    "A Go service uses Redis cache",
    [
      ["service.go", "API", "service.go"],
      ["redis.cache", "Cache", "redis.cache"],
    ],
  ],
  [
    "A Lambda saves objects into S3",
    [
      ["Lambda", "Uploader", "aws.lambda"],
      ["S3", "Objects", "aws.s3"],
    ],
  ],
  [
    "A .NET service writes Azure SQL",
    [
      ["service.dotnet", "Writer", "service.dotnet"],
      ["Azure SQL", "Database", "azure.sql"],
    ],
  ],
  [
    "Container Apps accesses Cosmos DB",
    [
      ["Container Apps", "API", "azure.container-apps"],
      ["Cosmos DB", "State", "azure.cosmos-db"],
    ],
  ],
  [
    "A mobile client calls an API gateway",
    [
      ["mobile", "Mobile", "client.mobile"],
      ["aws.api-gateway", "Gateway", "aws.api-gateway"],
    ],
  ],
  [
    "Front Door routes to App Service",
    [
      ["Front Door", "Ingress", "azure.front-door"],
      ["App Service", "Web app", "azure.app-service"],
    ],
  ],
  [
    "RabbitMQ routes to a Java worker",
    [
      // Bare "RabbitMQ" that "routes" fits an exchange as well as a queue.
      ["rabbitmq.queue", "Tasks", "rabbitmq.queue", ["rabbitmq.exchange"]],
      ["service.java", "Worker", "service.java"],
    ],
  ],
  [
    "Prometheus exports to Grafana",
    [
      ["Prometheus", "Metrics", "prometheus"],
      ["Grafana", "Dashboards", "grafana"],
    ],
  ],
  [
    "OpenTelemetry sends to Datadog",
    [
      ["OpenTelemetry", "Collector", "opentelemetry"],
      ["Datadog", "Telemetry", "datadog"],
    ],
  ],
  [
    "IoT devices publish into Event Hubs",
    [
      ["IoT", "Sensors", "client.iot"],
      ["Event Hubs", "Measurements", "azure.event-hubs"],
    ],
  ],
  [
    "A scheduler starts a .NET worker",
    [
      ["generic.scheduler", "Timer", "generic.scheduler"],
      ["service.dotnet", "Worker", "service.dotnet"],
    ],
  ],
  [
    "An external partner sends a webhook",
    [
      ["client.partner", "Partner", "client.partner"],
      ["generic.webhook", "Hook", "generic.webhook"],
    ],
  ],
  [
    "A service delivers email",
    [
      // "A service" names no technology: any processor passes (the ops pin the generic service).
      ["generic.service", "Notifications", "generic.service", ["role:processor"]],
      ["generic.email", "Email", "generic.email"],
    ],
  ],
  [
    "An ECS workload persists to DynamoDB",
    [
      ["aws.ecs", "Service", "aws.ecs"],
      ["DynamoDB", "Table", "aws.dynamodb"],
    ],
  ],
  [
    "A Docker service writes to Elasticsearch",
    [
      ["docker.container", "Indexer", "docker.container"],
      ["Elasticsearch", "Search", "elasticsearch"],
    ],
  ],
  [
    "A deployment forwards to a pod",
    [
      ["k8s.deployment", "Deployment", "k8s.deployment"],
      ["k8s.pod", "Pod", "k8s.pod"],
    ],
  ],
  [
    "An unspecified component connects to a generic database",
    [
      // "An unspecified component" can be any generic or processing stencil.
      ["unrecognized frobnicator", "Component", "generic.service", ["role:processor", "category:generic"]],
      ["generic.database", "Database", "generic.database"],
    ],
  ],
];
export const diagramEvals: DiagramEval[] = flows.map(([description, nodes]) => ({
  description,
  turns: [
    {
      ops: [
        ...nodes.map(([kind, label], i): DiagramOp => ({ op: "add_node", kind, label, key: `n${i}` })),
        ...nodes.slice(1).map((_, i): DiagramOp => ({
          op: "connect",
          from: `n${i}`,
          to: `n${i + 1}`,
          kind: i === nodes.length - 2 && nodes[nodes.length - 1][2] === "postgres" ? "sync" : "async",
        })),
      ],
      expected: {
        nodes: nodes.map(([, label, stencil, accept]) => ({ label, stencil, ...(accept ? { accept } : {}) })),
        edges: nodes.slice(1).map(([, label], i) => [nodes[i][1], label]),
      },
    },
  ],
}));
diagramEvals.push({
  description: "Publish an event to billing and shipping consumers inside an Azure boundary",
  turns: [
    {
      ops: [
        { op: "add_node", kind: "Kafka topic", label: "Orders", key: "topic" },
        { op: "add_node", kind: ".NET", label: "Billing", key: "billing" },
        { op: "add_node", kind: "Python", label: "Shipping", key: "shipping" },
        { op: "connect", from: "topic", to: "billing" },
        { op: "connect", from: "topic", to: "shipping" },
        { op: "add_boundary", label: "Azure", members: ["billing", "shipping"], tone: "azure" },
      ],
      expected: {
        nodes: [
          // "Publish an event" names no broker: any topic, queue or stream passes.
          { label: "Orders", stencil: "kafka.topic", accept: ["role:topic", "role:queue", "role:stream"] },
          // "billing and shipping consumers" names no language: any processor passes.
          { label: "Billing", stencil: "service.dotnet", accept: ["role:processor"] },
          { label: "Shipping", stencil: "service.python", accept: ["role:processor"] },
        ],
        edges: [
          ["Orders", "Billing"],
          ["Orders", "Shipping"],
        ],
      },
    },
  ],
});
const checkout: ExpectedGraph = {
  nodes: [
    { label: "Web", stencil: "client.browser" },
    { label: "API", stencil: "service.node" },
    { label: "Orders", stencil: "postgres" },
  ],
  edges: [
    ["Web", "API"],
    ["API", "Orders"],
  ],
};
diagramEvals.push({
  description:
    "Put the API and its database in a Checkout boundary, collapse it, then rename the API and show the detail",
  turns: [
    {
      ops: [
        { op: "add_node", kind: "browser", label: "Web", key: "web" },
        { op: "add_node", kind: "Node.js", label: "API", key: "api" },
        { op: "add_node", kind: "pg", label: "Orders", key: "db" },
        { op: "connect", from: "web", to: "api", kind: "sync" },
        { op: "connect", from: "api", to: "db", kind: "sync" },
        { op: "add_boundary", label: "Checkout", members: ["api", "db"] },
      ],
      expected: { ...checkout, collapsed: [] },
    },
    {
      ops: [{ op: "update", target: "Checkout", collapsed: true }],
      expected: { ...checkout, collapsed: ["Checkout"] },
    },
    {
      ops: [
        { op: "update", target: "API", label: "Checkout API" },
        { op: "update", target: "Checkout", collapsed: false },
      ],
      expected: {
        nodes: checkout.nodes.map((n) => (n.label === "API" ? { ...n, label: "Checkout API" } : n)),
        edges: [
          ["Web", "Checkout API"],
          ["Checkout API", "Orders"],
        ],
        collapsed: [],
      },
    },
  ],
});
diagramEvals.push({
  description: "Add an API and database, rename the API, insert a worker between them, then remove the worker",
  turns: [
    {
      ops: [
        { op: "add_node", kind: ".NET", label: "API", key: "a" },
        { op: "add_node", kind: "pg", label: "DB", key: "b" },
        { op: "connect", from: "a", to: "b", kind: "sync" },
      ],
      expected: {
        nodes: [
          { label: "API", stencil: "service.dotnet" },
          { label: "DB", stencil: "postgres" },
        ],
        edges: [["API", "DB"]],
      },
    },
    {
      ops: [{ op: "update", target: "API", label: "Orders API" }],
      expected: {
        nodes: [
          { label: "Orders API", stencil: "service.dotnet" },
          { label: "DB", stencil: "postgres" },
        ],
        edges: [["Orders API", "DB"]],
      },
    },
    {
      ops: [
        { op: "remove", targets: ["Orders API -> DB"] },
        { op: "add_node", kind: ".NET consumer", label: "Worker", key: "worker" },
        { op: "connect", from: "Orders API", to: "worker" },
        { op: "connect", from: "worker", to: "DB", kind: "sync" },
      ],
      expected: {
        nodes: [
          { label: "Orders API", stencil: "service.dotnet" },
          { label: "DB", stencil: "postgres" },
          { label: "Worker", stencil: "service.dotnet" },
        ],
        edges: [
          ["Orders API", "Worker"],
          ["Worker", "DB"],
        ],
      },
    },
    {
      ops: [
        { op: "remove", targets: ["Worker"] },
        { op: "connect", from: "Orders API", to: "DB", kind: "sync" },
      ],
      expected: {
        nodes: [
          { label: "Orders API", stencil: "service.dotnet" },
          { label: "DB", stencil: "postgres" },
        ],
        edges: [["Orders API", "DB"]],
      },
    },
  ],
});
