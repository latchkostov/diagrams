// The databases and brokers traces name, and the stencils they get. Maps, not objects: the names come from the file, and
// "constructor" is a property of every object.

/** db.system.name and the older db.system → stencil. */
export const DATABASES = new Map([
  ["postgresql", "postgres"],
  ["postgres", "postgres"],
  ["mysql", "mysql"],
  ["mariadb", "mariadb"],
  ["microsoft.sql_server", "sqlserver"],
  ["mssql", "sqlserver"],
  ["oracle.db", "oracle.database"],
  ["oracle", "oracle.database"],
  ["sqlite", "sqlite"],
  ["mongodb", "mongodb"],
  ["redis", "redis.cache"],
  ["valkey", "valkey"],
  ["memcached", "memcached"],
  ["cassandra", "cassandra"],
  ["elasticsearch", "elasticsearch"],
  ["opensearch", "opensearch"],
  ["aws.dynamodb", "aws.dynamodb"],
  ["dynamodb", "aws.dynamodb"],
  ["aws.redshift", "aws.redshift"],
  ["redshift", "aws.redshift"],
  ["azure.cosmosdb", "azure.cosmos-db"],
  ["cosmosdb", "azure.cosmos-db"],
  ["gcp.spanner", "gcp.spanner"],
  ["spanner", "gcp.spanner"],
  ["clickhouse", "clickhouse"],
  ["influxdb", "influxdb"],
  ["couchbase", "couchbase"],
  ["snowflake", "snowflake"],
  ["bigquery", "gcp.bigquery"],
  // OpenTracing's db.type, and a query tag, say no more than that it's SQL.
  ["sql", "generic.database"],
  ["other_sql", "generic.database"],
]);
export const CACHES = new Set(["redis", "valkey", "memcached"]);
/** messaging.system.name and the older messaging.system → stencil. */
export const BROKERS = new Map([
  ["kafka", "kafka.topic"],
  ["rabbitmq", "rabbitmq.queue"],
  ["aws.sqs", "aws.sqs"],
  ["aws_sqs", "aws.sqs"],
  ["sqs", "aws.sqs"],
  ["aws.sns", "aws.sns"],
  ["sns", "aws.sns"],
  ["azure.servicebus", "azure.service-bus.queue"],
  ["servicebus", "azure.service-bus.queue"],
  ["azure.eventhubs", "azure.event-hubs"],
  ["eventhubs", "azure.event-hubs"],
  ["azure.eventgrid", "azure.event-grid"],
  ["eventgrid", "azure.event-grid"],
  ["azqueues", "azure.storage-queue"],
  ["gcp.pubsub", "gcp.pubsub"],
  ["gcp_pubsub", "gcp.pubsub"],
  ["pulsar", "pulsar.topic"],
  ["nats", "nats.subject"],
  ["mqtt", "mqtt.broker"],
  ["activemq", "activemq.queue"],
  ["kinesis", "aws.kinesis"],
  ["aws_kinesis", "aws.kinesis"],
  ["redis", "redis.stream"],
  ["jms", "generic.queue"],
  ["jms.topic", "generic.topic"],
]);

const ALIASES = new Map([
  ["memcache", "memcached"],
  ["mongo", "mongodb"],
  ["sql server", "mssql"],
]);
const databaseNamed = (name: string) => {
  const key = ALIASES.get(name) ?? name;
  return DATABASES.has(key) ? key : undefined;
};

/** "sql" says no more than that it's a database: a name says more. */
export const isAnySql = (system: string) => system === "sql" || system === "other_sql";

/** A peer called just "mysql" or "memcache" is that product. */
export const databaseSystem = (peer: string): string | undefined => databaseNamed(peer.toLowerCase());

/** The peer of a call known to be to a database: "mysql-shop" (as Brave writes it) is MySQL's "shop". */
export function databaseOfPeer(peer: string): { system?: string; name?: string } {
  const whole = databaseSystem(peer);
  if (whole) return { system: whole };
  const at = peer.search(/[-_:]/);
  const system = at > 0 ? databaseSystem(peer.slice(0, at)) : undefined;
  if (!system) return { name: peer };
  const name = peer.slice(at + 1);
  // "mysql-{id}": nothing left to call it by.
  return /\p{L}/u.test(name.replaceAll("{id}", "")) ? { system, name } : { system };
}

/** "kafka", "shop-kafka", "rabbitmq:5672": the broker a producer's or a consumer's peer is. */
export const brokerSystem = (peer: string): string | undefined =>
  peer
    .toLowerCase()
    .split(/[-_.:/ ]/)
    .map((word) => (word === "rabbit" ? "rabbitmq" : word))
    .find((word) => BROKERS.has(word));
