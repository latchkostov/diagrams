# Live Diagrams

Draw architecture and event-driven system diagrams with live message-flow simulations as editable .diagram.json files.

Try asking “Draw an order pipeline with a Kafka topic. Show what happens to the backlog when the
billing worker goes offline for 30 seconds and then recovers.”

Open the resulting file in Live Diagrams using **File > Open…**. The app fills in missing positions.
Select **Live** to play the simulation. Use **Export** for an image or offline HTML.

The plugin uses no scripts, connectors or background services. It requires no account or API key.
The browser reads your diagram locally. Anyone with the file can read and edit it. Work diagrams
are marked Private. Keep credentials and personal data out of diagrams and support requests.
Your agent platform handles conversations and files under its own policies.

For adults documenting system architectures. Licensed under MIT. See LICENSE.md.

## Example diagram

```json
{
  "format": "diagrams/v2",
  "planning": { "revision": "p3-w3" },
  "title": "Order events",
  "nodes": [
    { "id": "api", "stencil": "service.node", "label": "Orders API" },
    { "id": "orders", "stencil": "kafka.topic", "label": "Kafka", "sublabel": "orders.created" },
    { "id": "billing", "stencil": "service.java", "label": "Billing" },
    { "id": "db", "stencil": "postgres", "label": "Billing DB" }
  ],
  "edges": [
    { "id": "e1", "from": "api", "to": "orders", "kind": "async", "label": "OrderPlaced" },
    { "id": "e2", "from": "orders", "to": "billing", "kind": "async" },
    { "id": "e3", "from": "billing", "to": "db", "kind": "sync" }
  ]
}
```

## Stencils by simulation role

Use an exact id for each node's `stencil`. If none fits, choose a `generic.*` id and describe the component
in its label. The bundled simulation guide explains how each role handles traffic.

### topic

`aws.eventbridge`, `aws.sns`, `azure.event-grid`, `azure.service-bus.topic`, `gcp.pubsub`, `generic.topic`, `kafka.topic`, `mqtt.broker`, `nats.subject`, `pulsar.topic`, `rabbitmq.exchange`

### none

`auth0`, `aws.cognito`, `aws.iam-role`, `aws.parameter-store`, `aws.secrets-manager`, `azure.app-config`, `azure.key-vault`, `azure.managed-identity`, `clerk`, `entra-id`, `firebase.auth`, `gcp.secret-manager`, `gcp.service-account`, `generic.config-store`, `generic.identity-provider`, `generic.secret-store`, `k8s.configmap`, `k8s.secret`, `kafka.cluster`, `kafka.schema-registry`, `keycloak`, `launchdarkly`, `okta`, `statsig`, `unleash`, `vault`

### processor

`airbyte`, `anthropic.claude`, `aws.bedrock`, `aws.ecs`, `aws.lambda`, `aws.step-functions`, `azure.aks`, `azure.app-service`, `azure.container-apps`, `azure.data-factory`, `azure.functions`, `azure.logic-apps`, `azure.static-web-apps`, `camunda`, `cloudflare.workers`, `dbt`, `docker.container`, `fastly.compute`, `flink`, `gcp.cloud-functions`, `gcp.cloud-run`, `gcp.dataflow`, `gcp.gke`, `generic.batch-job`, `generic.llm`, `generic.ml-model`, `generic.projection`, `generic.rate-limiter`, `generic.reverse-etl`, `generic.saga`, `generic.service`, `google.gemini`, `grpc`, `k8s.deployment`, `k8s.pod`, `kafka.connect`, `kafka.ksqldb`, `kafka.streams`, `mistral.api`, `netlify`, `openai`, `opentelemetry`, `service.dotnet`, `service.go`, `service.java`, `service.node`, `service.python`, `snowflake.snowpipe`, `temporal`, `vercel`

### queue

`activemq.queue`, `aws.mq`, `aws.sqs`, `azure.service-bus.queue`, `azure.storage-queue`, `generic.queue`, `rabbitmq.queue`

### stream

`aws.kinesis`, `aws.msk`, `azure.event-hubs`, `confluent.cloud`, `generic.event-store`, `redis.stream`, `redpanda.topic`

### source

`airflow`, `argocd`, `circleci`, `client.angular`, `client.browser`, `client.compose`, `client.flutter`, `client.iot`, `client.mobile`, `client.nextjs`, `client.nuxt`, `client.react`, `client.react-native`, `client.svelte`, `client.swiftui`, `client.team`, `client.user`, `client.vue`, `debezium`, `generic.scheduler`, `generic.webhook`, `github`, `github-actions`, `gitlab.ci`, `jenkins`, `terraform`

### gateway

`akamai`, `akamai.app-api-protector`, `apisix`, `arista.switch`, `aruba.cx`, `aws.api-gateway`, `aws.cloudfront`, `aws.elb`, `aws.route53`, `aws.waf`, `azure.api-management`, `azure.app-gateway`, `azure.front-door`, `azure.signalr`, `azure.traffic-manager`, `bunny.cdn`, `checkpoint.quantum`, `cisco.catalyst`, `cisco.isr`, `cisco.nexus`, `cisco.secure-firewall`, `cloudflare`, `cloudflare.dns`, `cloudflare.waf`, `envoy`, `f5.bigip`, `fastly`, `fortinet.fortigate`, `gcp.apigee`, `gcp.cloud-cdn`, `gcp.cloud-dns`, `gcp.cloud-load-balancing`, `generic.adc`, `generic.cdn`, `generic.dns`, `generic.firewall`, `generic.ngfw`, `generic.router`, `generic.switch`, `godaddy.dns`, `graphql`, `haproxy`, `hostinger.dns`, `imperva.waf`, `ionos.dns`, `istio`, `juniper.ex`, `juniper.mx`, `juniper.qfx`, `juniper.srx`, `kong`, `linkerd`, `load-balancer`, `netscaler.adc`, `nginx`, `paloalto.ngfw`, `sucuri.waf`, `traefik`

### store

`adobe.aem`, `aws.aurora`, `aws.dynamodb`, `aws.redshift`, `aws.s3`, `azure.blob-storage`, `azure.cosmos-db`, `azure.redis`, `azure.sql`, `azure.synapse`, `backblaze.b2`, `cassandra`, `clickhouse`, `cloudflare.r2`, `couchbase`, `databricks`, `elasticsearch`, `firebase`, `gcp.bigquery`, `gcp.cloud-sql`, `gcp.cloud-storage`, `gcp.firestore`, `gcp.spanner`, `generic.cache`, `generic.database`, `generic.file`, `generic.search-index`, `generic.vector-db`, `generic.warehouse`, `influxdb`, `mariadb`, `memcached`, `microsoft-fabric`, `milvus`, `minio`, `mongodb`, `mysql`, `opensearch`, `oracle.database`, `pinecone`, `postgres`, `qdrant`, `redis.cache`, `snowflake`, `solr`, `sqlite`, `sqlserver`, `supabase`, `timescaledb`, `valkey`, `wasabi`, `weaviate`

### sink

`adyen`, `aws.cloudwatch`, `aws.ses`, `azure.app-insights`, `braintree`, `braze`, `client.partner`, `datadog`, `dynatrace`, `elastic.apm`, `firebase.fcm`, `generic.email`, `generic.external-api`, `generic.marketing`, `generic.push`, `generic.sms`, `grafana`, `grafana.tempo`, `hubspot`, `iterable`, `jaeger`, `kibana`, `loki`, `looker`, `mailgun`, `new-relic`, `onesignal`, `paypal`, `postmark`, `prometheus`, `salesforce`, `segment`, `sendgrid`, `sentry`, `shopify`, `slack`, `splunk`, `square`, `stripe`, `tableau`, `twilio`
