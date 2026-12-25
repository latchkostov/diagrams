import { msg, type PlainKey } from "../i18n/core";
import { educationIdFor, type StencilEducationId } from "./educationIds";
import { STENCIL_EDUCATION_DOES, stencilEducationSummary } from "./educationSummary";

export { stencilEducationSummary };

export interface StencilEducationEntry {
  readonly doesKey: PlainKey;
  readonly limitsKey: PlainKey;
  readonly fixKey: PlainKey;
  readonly does: () => string;
  readonly limits: () => string;
  readonly fix: () => string;
}

const entry = (
  id: StencilEducationId,
  limitsKey: PlainKey,
  fixKey: PlainKey,
  limits: () => string,
  fix: () => string,
): StencilEducationEntry => ({
  ...STENCIL_EDUCATION_DOES[id],
  limitsKey,
  fixKey,
  limits,
  fix,
});

/**
 * Shared, lazily loaded full education entries (10 P8 + 45 P9 = 55).
 * `limits` and `fix` keys live in the optional `stencilAbout` i18n bucket; only surfaces that
 * open About (`LazyStencilAbout` in the inspector, `StencilDrawer` in the gallery, and the Lab)
 * import this module.
 */
export const STENCIL_EDUCATION: Readonly<Record<StencilEducationId, StencilEducationEntry>> = {
  "generic.service": entry(
    "generic.service",
    "stencil.education.genericService.limits",
    "stencil.education.genericService.fix",
    msg("stencil.education.genericService.limits"),
    msg("stencil.education.genericService.fix"),
  ),
  "aws.api-gateway": entry(
    "aws.api-gateway",
    "stencil.education.awsApiGateway.limits",
    "stencil.education.awsApiGateway.fix",
    msg("stencil.education.awsApiGateway.limits"),
    msg("stencil.education.awsApiGateway.fix"),
  ),
  "f5.bigip": entry(
    "f5.bigip",
    "stencil.education.f5Bigip.limits",
    "stencil.education.f5Bigip.fix",
    msg("stencil.education.f5Bigip.limits"),
    msg("stencil.education.f5Bigip.fix"),
  ),
  "aws.sqs": entry(
    "aws.sqs",
    "stencil.education.awsSqs.limits",
    "stencil.education.awsSqs.fix",
    msg("stencil.education.awsSqs.limits"),
    msg("stencil.education.awsSqs.fix"),
  ),
  "kafka.topic": entry(
    "kafka.topic",
    "stencil.education.kafkaTopic.limits",
    "stencil.education.kafkaTopic.fix",
    msg("stencil.education.kafkaTopic.limits"),
    msg("stencil.education.kafkaTopic.fix"),
  ),
  postgres: entry(
    "postgres",
    "stencil.education.postgres.limits",
    "stencil.education.postgres.fix",
    msg("stencil.education.postgres.limits"),
    msg("stencil.education.postgres.fix"),
  ),
  "redis.cache": entry(
    "redis.cache",
    "stencil.education.redisCache.limits",
    "stencil.education.redisCache.fix",
    msg("stencil.education.redisCache.limits"),
    msg("stencil.education.redisCache.fix"),
  ),
  "aws.lambda": entry(
    "aws.lambda",
    "stencil.education.awsLambda.limits",
    "stencil.education.awsLambda.fix",
    msg("stencil.education.awsLambda.limits"),
    msg("stencil.education.awsLambda.fix"),
  ),
  "client.browser": entry(
    "client.browser",
    "stencil.education.clientBrowser.limits",
    "stencil.education.clientBrowser.fix",
    msg("stencil.education.clientBrowser.limits"),
    msg("stencil.education.clientBrowser.fix"),
  ),
  "generic.external-api": entry(
    "generic.external-api",
    "stencil.education.genericExternalApi.limits",
    "stencil.education.genericExternalApi.fix",
    msg("stencil.education.genericExternalApi.limits"),
    msg("stencil.education.genericExternalApi.fix"),
  ),
  "generic.batch-job": entry(
    "generic.batch-job",
    "stencil.education.genericBatchJob.limits",
    "stencil.education.genericBatchJob.fix",
    msg("stencil.education.genericBatchJob.limits"),
    msg("stencil.education.genericBatchJob.fix"),
  ),
  "generic.rate-limiter": entry(
    "generic.rate-limiter",
    "stencil.education.genericRateLimiter.limits",
    "stencil.education.genericRateLimiter.fix",
    msg("stencil.education.genericRateLimiter.limits"),
    msg("stencil.education.genericRateLimiter.fix"),
  ),
  opentelemetry: entry(
    "opentelemetry",
    "stencil.education.opentelemetry.limits",
    "stencil.education.opentelemetry.fix",
    msg("stencil.education.opentelemetry.limits"),
    msg("stencil.education.opentelemetry.fix"),
  ),
  "azure.functions": entry(
    "azure.functions",
    "stencil.education.serverlessFunction.limits",
    "stencil.education.serverlessFunction.fix",
    msg("stencil.education.serverlessFunction.limits"),
    msg("stencil.education.serverlessFunction.fix"),
  ),
  "generic.saga": entry(
    "generic.saga",
    "stencil.education.workflowOrchestrator.limits",
    "stencil.education.workflowOrchestrator.fix",
    msg("stencil.education.workflowOrchestrator.limits"),
    msg("stencil.education.workflowOrchestrator.fix"),
  ),
  flink: entry(
    "flink",
    "stencil.education.streamProcessor.limits",
    "stencil.education.streamProcessor.fix",
    msg("stencil.education.streamProcessor.limits"),
    msg("stencil.education.streamProcessor.fix"),
  ),
  "generic.scheduler": entry(
    "generic.scheduler",
    "stencil.education.scheduler.limits",
    "stencil.education.scheduler.fix",
    msg("stencil.education.scheduler.limits"),
    msg("stencil.education.scheduler.fix"),
  ),
  "github-actions": entry(
    "github-actions",
    "stencil.education.ciCdDeployer.limits",
    "stencil.education.ciCdDeployer.fix",
    msg("stencil.education.ciCdDeployer.limits"),
    msg("stencil.education.ciCdDeployer.fix"),
  ),
  "aws.kinesis": entry(
    "aws.kinesis",
    "stencil.education.awsKinesis.limits",
    "stencil.education.awsKinesis.fix",
    msg("stencil.education.awsKinesis.limits"),
    msg("stencil.education.awsKinesis.fix"),
  ),
  "generic.event-store": entry(
    "generic.event-store",
    "stencil.education.partitionedStream.limits",
    "stencil.education.partitionedStream.fix",
    msg("stencil.education.partitionedStream.limits"),
    msg("stencil.education.partitionedStream.fix"),
  ),
  "generic.topic": entry(
    "generic.topic",
    "stencil.education.pubsubTopic.limits",
    "stencil.education.pubsubTopic.fix",
    msg("stencil.education.pubsubTopic.limits"),
    msg("stencil.education.pubsubTopic.fix"),
  ),
  "gcp.pubsub": entry(
    "gcp.pubsub",
    "stencil.education.gcpPubsub.limits",
    "stencil.education.gcpPubsub.fix",
    msg("stencil.education.gcpPubsub.limits"),
    msg("stencil.education.gcpPubsub.fix"),
  ),
  "azure.service-bus.topic": entry(
    "azure.service-bus.topic",
    "stencil.education.azureServiceBusTopic.limits",
    "stencil.education.azureServiceBusTopic.fix",
    msg("stencil.education.azureServiceBusTopic.limits"),
    msg("stencil.education.azureServiceBusTopic.fix"),
  ),
  "rabbitmq.exchange": entry(
    "rabbitmq.exchange",
    "stencil.education.rabbitmqExchange.limits",
    "stencil.education.rabbitmqExchange.fix",
    msg("stencil.education.rabbitmqExchange.limits"),
    msg("stencil.education.rabbitmqExchange.fix"),
  ),
  "generic.queue": entry(
    "generic.queue",
    "stencil.education.messageQueue.limits",
    "stencil.education.messageQueue.fix",
    msg("stencil.education.messageQueue.limits"),
    msg("stencil.education.messageQueue.fix"),
  ),
  "azure.service-bus.queue": entry(
    "azure.service-bus.queue",
    "stencil.education.azureServiceBusQueue.limits",
    "stencil.education.azureServiceBusQueue.fix",
    msg("stencil.education.azureServiceBusQueue.limits"),
    msg("stencil.education.azureServiceBusQueue.fix"),
  ),
  "azure.storage-queue": entry(
    "azure.storage-queue",
    "stencil.education.azureStorageQueue.limits",
    "stencil.education.azureStorageQueue.fix",
    msg("stencil.education.azureStorageQueue.limits"),
    msg("stencil.education.azureStorageQueue.fix"),
  ),
  "rabbitmq.queue": entry(
    "rabbitmq.queue",
    "stencil.education.rabbitmqQueue.limits",
    "stencil.education.rabbitmqQueue.fix",
    msg("stencil.education.rabbitmqQueue.limits"),
    msg("stencil.education.rabbitmqQueue.fix"),
  ),
  mongodb: entry(
    "mongodb",
    "stencil.education.nosqlStore.limits",
    "stencil.education.nosqlStore.fix",
    msg("stencil.education.nosqlStore.limits"),
    msg("stencil.education.nosqlStore.fix"),
  ),
  "aws.dynamodb": entry(
    "aws.dynamodb",
    "stencil.education.awsDynamodb.limits",
    "stencil.education.awsDynamodb.fix",
    msg("stencil.education.awsDynamodb.limits"),
    msg("stencil.education.awsDynamodb.fix"),
  ),
  "generic.file": entry(
    "generic.file",
    "stencil.education.objectStore.limits",
    "stencil.education.objectStore.fix",
    msg("stencil.education.objectStore.limits"),
    msg("stencil.education.objectStore.fix"),
  ),
  "generic.search-index": entry(
    "generic.search-index",
    "stencil.education.searchIndex.limits",
    "stencil.education.searchIndex.fix",
    msg("stencil.education.searchIndex.limits"),
    msg("stencil.education.searchIndex.fix"),
  ),
  "generic.vector-db": entry(
    "generic.vector-db",
    "stencil.education.vectorStore.limits",
    "stencil.education.vectorStore.fix",
    msg("stencil.education.vectorStore.limits"),
    msg("stencil.education.vectorStore.fix"),
  ),
  "generic.warehouse": entry(
    "generic.warehouse",
    "stencil.education.dataWarehouse.limits",
    "stencil.education.dataWarehouse.fix",
    msg("stencil.education.dataWarehouse.limits"),
    msg("stencil.education.dataWarehouse.fix"),
  ),
  kong: entry(
    "kong",
    "stencil.education.apiGateway.limits",
    "stencil.education.apiGateway.fix",
    msg("stencil.education.apiGateway.limits"),
    msg("stencil.education.apiGateway.fix"),
  ),
  graphql: entry(
    "graphql",
    "stencil.education.graphqlApi.limits",
    "stencil.education.graphqlApi.fix",
    msg("stencil.education.graphqlApi.limits"),
    msg("stencil.education.graphqlApi.fix"),
  ),
  "generic.cdn": entry(
    "generic.cdn",
    "stencil.education.edgeCdn.limits",
    "stencil.education.edgeCdn.fix",
    msg("stencil.education.edgeCdn.limits"),
    msg("stencil.education.edgeCdn.fix"),
  ),
  "load-balancer": entry(
    "load-balancer",
    "stencil.education.loadBalancer.limits",
    "stencil.education.loadBalancer.fix",
    msg("stencil.education.loadBalancer.limits"),
    msg("stencil.education.loadBalancer.fix"),
  ),
  istio: entry(
    "istio",
    "stencil.education.serviceMesh.limits",
    "stencil.education.serviceMesh.fix",
    msg("stencil.education.serviceMesh.limits"),
    msg("stencil.education.serviceMesh.fix"),
  ),
  "generic.dns": entry(
    "generic.dns",
    "stencil.education.dnsRouting.limits",
    "stencil.education.dnsRouting.fix",
    msg("stencil.education.dnsRouting.limits"),
    msg("stencil.education.dnsRouting.fix"),
  ),
  "generic.adc": entry(
    "generic.adc",
    "stencil.education.networkAdc.limits",
    "stencil.education.networkAdc.fix",
    msg("stencil.education.networkAdc.limits"),
    msg("stencil.education.networkAdc.fix"),
  ),
  "generic.firewall": entry(
    "generic.firewall",
    "stencil.education.wafFirewall.limits",
    "stencil.education.wafFirewall.fix",
    msg("stencil.education.wafFirewall.limits"),
    msg("stencil.education.wafFirewall.fix"),
  ),
  "generic.ngfw": entry(
    "generic.ngfw",
    "stencil.education.ngfwAppliance.limits",
    "stencil.education.ngfwAppliance.fix",
    msg("stencil.education.ngfwAppliance.limits"),
    msg("stencil.education.ngfwAppliance.fix"),
  ),
  "generic.router": entry(
    "generic.router",
    "stencil.education.networkForwarding.limits",
    "stencil.education.networkForwarding.fix",
    msg("stencil.education.networkForwarding.limits"),
    msg("stencil.education.networkForwarding.fix"),
  ),
  datadog: entry(
    "datadog",
    "stencil.education.telemetrySink.limits",
    "stencil.education.telemetrySink.fix",
    msg("stencil.education.telemetrySink.limits"),
    msg("stencil.education.telemetrySink.fix"),
  ),
  looker: entry(
    "looker",
    "stencil.education.biAnalytics.limits",
    "stencil.education.biAnalytics.fix",
    msg("stencil.education.biAnalytics.limits"),
    msg("stencil.education.biAnalytics.fix"),
  ),
  "generic.secret-store": entry(
    "generic.secret-store",
    "stencil.education.secretStore.limits",
    "stencil.education.secretStore.fix",
    msg("stencil.education.secretStore.limits"),
    msg("stencil.education.secretStore.fix"),
  ),
  "generic.config-store": entry(
    "generic.config-store",
    "stencil.education.configStore.limits",
    "stencil.education.configStore.fix",
    msg("stencil.education.configStore.limits"),
    msg("stencil.education.configStore.fix"),
  ),
  "generic.identity-provider": entry(
    "generic.identity-provider",
    "stencil.education.identityProvider.limits",
    "stencil.education.identityProvider.fix",
    msg("stencil.education.identityProvider.limits"),
    msg("stencil.education.identityProvider.fix"),
  ),
  "kafka.cluster": entry(
    "kafka.cluster",
    "stencil.education.messagingInfra.limits",
    "stencil.education.messagingInfra.fix",
    msg("stencil.education.messagingInfra.limits"),
    msg("stencil.education.messagingInfra.fix"),
  ),
  "k8s.deployment": entry(
    "k8s.deployment",
    "stencil.education.clusterDeployment.limits",
    "stencil.education.clusterDeployment.fix",
    msg("stencil.education.clusterDeployment.limits"),
    msg("stencil.education.clusterDeployment.fix"),
  ),
  "client.mobile": entry(
    "client.mobile",
    "stencil.education.clientApp.limits",
    "stencil.education.clientApp.fix",
    msg("stencil.education.clientApp.limits"),
    msg("stencil.education.clientApp.fix"),
  ),
  "generic.webhook": entry(
    "generic.webhook",
    "stencil.education.eventSource.limits",
    "stencil.education.eventSource.fix",
    msg("stencil.education.eventSource.limits"),
    msg("stencil.education.eventSource.fix"),
  ),
  stripe: entry(
    "stripe",
    "stencil.education.stripeApi.limits",
    "stencil.education.stripeApi.fix",
    msg("stencil.education.stripeApi.limits"),
    msg("stencil.education.stripeApi.fix"),
  ),
  "generic.llm": entry(
    "generic.llm",
    "stencil.education.modelApi.limits",
    "stencil.education.modelApi.fix",
    msg("stencil.education.modelApi.limits"),
    msg("stencil.education.modelApi.fix"),
  ),
};

/** Look up education content for `stencilId`, resolving via product override or family default. */
export function stencilEducation(stencilId: string): StencilEducationEntry | undefined {
  const id = educationIdFor(stencilId);
  return id ? STENCIL_EDUCATION[id] : undefined;
}
