import { VENDOR_PARENTS, baseStencilId } from "./vendorParents";
import { FREE_CALLER_PROFILES } from "./freeCallerProfiles";
import type { FamilyId, StencilProfile } from "./profiles";

/** Each family's stencils, by id. Those whose callers don't wait by default are in ./freeCallerProfiles.ts. */
const STENCILS: Partial<Record<FamilyId, string>> = {
  log: `
    kafka.topic
    azure.event-hubs
    aws.kinesis
    redis.stream
    confluent.cloud
    pulsar.topic
    aws.msk
    generic.event-store
  `,
  dependency: `
    kafka.cluster
    kafka.schema-registry
    azure.aks
    k8s.deployment
    gcp.gke
    azure.key-vault
    entra-id
    vault
    okta
    auth0
    keycloak
    azure.app-config
    azure.managed-identity
    aws.secrets-manager
    aws.parameter-store
    aws.iam-role
    gcp.service-account
    gcp.secret-manager
    k8s.configmap
    k8s.secret
    terraform
    argocd
    generic.config-store
    generic.secret-store
    generic.identity-provider
  `,
  "stream-processor": `
    kafka.connect
    kafka.ksqldb
    kafka.streams
    flink
    gcp.dataflow
    azure.data-factory
    dbt
    airbyte
    snowflake.snowpipe
    generic.reverse-etl
  `,
  queue: `
    azure.service-bus.queue
    azure.storage-queue
    rabbitmq.queue
    aws.sqs
    aws.mq
    generic.queue
  `,
  pubsub: `
    azure.service-bus.topic
    azure.event-grid
    rabbitmq.exchange
    aws.sns
    aws.eventbridge
    gcp.pubsub
    nats.subject
    mqtt.broker
    generic.topic
  `,
  client: `
    debezium
    client.user
    client.browser
    client.mobile
    client.react
    client.vue
    client.angular
    client.svelte
    client.nextjs
    client.nuxt
    client.react-native
    client.flutter
    client.swiftui
    client.compose
    client.iot
    client.team
    github
    generic.webhook
  `,
  serverless: `
    azure.functions
    aws.lambda
    gcp.cloud-functions
    cloudflare.workers
  `,
  service: `
    azure.app-service
    azure.container-apps
    aws.ecs
    k8s.pod
    docker.container
    service.dotnet
    service.java
    service.node
    service.python
    service.go
    gcp.cloud-run
    azure.static-web-apps
    vercel
    netlify
    grpc
    opentelemetry
    generic.service
    generic.batch-job
    generic.projection
    generic.rate-limiter
  `,
  scheduler: `
    airflow
    generic.scheduler
    github-actions
  `,
  sql: `
    postgres
    mysql
    sqlserver
    azure.sql
    gcp.spanner
    gcp.cloud-sql
    aws.aurora
    supabase
    generic.database
  `,
  nosql: `
    azure.cosmos-db
    mongodb
    aws.dynamodb
    gcp.firestore
    cassandra
    firebase
  `,
  object: `
    azure.blob-storage
    aws.s3
    adobe.aem
    minio
    generic.file
    gcp.cloud-storage
  `,
  cache: `
    azure.redis
    redis.cache
    generic.cache
  `,
  search: `
    elasticsearch
    pinecone
    generic.search-index
    generic.vector-db
  `,
  warehouse: `
    snowflake
    databricks
    gcp.bigquery
    aws.redshift
    clickhouse
    azure.synapse
    microsoft-fabric
    generic.warehouse
  `,
  dns: `
    generic.dns
    aws.route53
    azure.traffic-manager
  `,
  telemetry: `
    grafana
    prometheus
    datadog
    azure.app-insights
    splunk
    loki
    jaeger
    kibana
    new-relic
    sentry
    aws.cloudwatch
    looker
    tableau
  `,
  "external-api": `
    client.partner
    stripe
    iterable
    braze
    segment
    shopify
    paypal
    adyen
    twilio
    sendgrid
    salesforce
    hubspot
    slack
    generic.email
    generic.push
    generic.sms
    generic.external-api
    generic.marketing
  `,
  "model-api": `
    openai
    anthropic.claude
    generic.ml-model
    generic.llm
  `,
};

const BASE_PROFILES: Readonly<Record<string, StencilProfile>> = {
  ...FREE_CALLER_PROFILES,
  ...Object.fromEntries(
    Object.entries(STENCILS).flatMap(([family, ids]) =>
      ids
        .trim()
        .split(/\s+/)
        .map((id) => [id, { family: family as FamilyId }]),
    ),
  ),
};

export const PROFILES: Readonly<Record<string, StencilProfile>> = {
  ...BASE_PROFILES,
  ...Object.fromEntries(Object.entries(VENDOR_PARENTS).map(([id, parent]) => [id, BASE_PROFILES[parent]])),
};

/** Lightweight family lookup for canvas call settings; presets stay lazy. */
export function familyOf(stencil: string) {
  stencil = baseStencilId(stencil);
  return Object.hasOwn(PROFILES, stencil) ? PROFILES[stencil].family : undefined;
}
