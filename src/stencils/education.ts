import { msg } from "../i18n/core";
import { educationIdFor, type StencilEducationId } from "./educationIds";
import { STENCIL_SUMMARIES } from "./educationSummary";

export interface StencilEducationEntry {
  readonly does: () => string;
  readonly limits: () => string;
  readonly fix: () => string;
}

/** The About guides. Only `StencilAbout` imports them: their text is in the optional `stencilAbout` catalog. */
export const STENCIL_EDUCATION: Readonly<Record<StencilEducationId, StencilEducationEntry>> = {
  "generic.service": {
    does: STENCIL_SUMMARIES["generic.service"],
    limits: msg("stencil.education.genericService.limits"),
    fix: msg("stencil.education.genericService.fix"),
  },
  "aws.api-gateway": {
    does: STENCIL_SUMMARIES["aws.api-gateway"],
    limits: msg("stencil.education.awsApiGateway.limits"),
    fix: msg("stencil.education.awsApiGateway.fix"),
  },
  "f5.bigip": {
    does: STENCIL_SUMMARIES["f5.bigip"],
    limits: msg("stencil.education.f5Bigip.limits"),
    fix: msg("stencil.education.f5Bigip.fix"),
  },
  "aws.sqs": {
    does: STENCIL_SUMMARIES["aws.sqs"],
    limits: msg("stencil.education.awsSqs.limits"),
    fix: msg("stencil.education.awsSqs.fix"),
  },
  "kafka.topic": {
    does: STENCIL_SUMMARIES["kafka.topic"],
    limits: msg("stencil.education.kafkaTopic.limits"),
    fix: msg("stencil.education.kafkaTopic.fix"),
  },
  postgres: {
    does: STENCIL_SUMMARIES.postgres,
    limits: msg("stencil.education.postgres.limits"),
    fix: msg("stencil.education.postgres.fix"),
  },
  "redis.cache": {
    does: STENCIL_SUMMARIES["redis.cache"],
    limits: msg("stencil.education.redisCache.limits"),
    fix: msg("stencil.education.redisCache.fix"),
  },
  "aws.lambda": {
    does: STENCIL_SUMMARIES["aws.lambda"],
    limits: msg("stencil.education.awsLambda.limitsV2"),
    fix: msg("stencil.education.awsLambda.fix"),
  },
  "client.browser": {
    does: STENCIL_SUMMARIES["client.browser"],
    limits: msg("stencil.education.clientBrowser.limits"),
    fix: msg("stencil.education.clientBrowser.fix"),
  },
  "generic.external-api": {
    does: STENCIL_SUMMARIES["generic.external-api"],
    limits: msg("stencil.education.genericExternalApi.limitsV2"),
    fix: msg("stencil.education.genericExternalApi.fix"),
  },
  "generic.batch-job": {
    does: msg("stencil.education.genericBatchJob.does"),
    limits: msg("stencil.education.genericBatchJob.limits"),
    fix: msg("stencil.education.genericBatchJob.fix"),
  },
  "generic.rate-limiter": {
    does: msg("stencil.education.genericRateLimiter.does"),
    limits: msg("stencil.education.genericRateLimiter.limits"),
    fix: msg("stencil.education.genericRateLimiter.fix"),
  },
  opentelemetry: {
    does: msg("stencil.education.opentelemetry.does"),
    limits: msg("stencil.education.opentelemetry.limits"),
    fix: msg("stencil.education.opentelemetry.fix"),
  },
  "azure.functions": {
    does: msg("stencil.education.serverlessFunction.does"),
    limits: msg("stencil.education.serverlessFunction.limits"),
    fix: msg("stencil.education.serverlessFunction.fix"),
  },
  "generic.saga": {
    does: msg("stencil.education.workflowOrchestrator.does"),
    limits: msg("stencil.education.workflowOrchestrator.limits"),
    fix: msg("stencil.education.workflowOrchestrator.fix"),
  },
  flink: {
    does: msg("stencil.education.streamProcessor.does"),
    limits: msg("stencil.education.streamProcessor.limits"),
    fix: msg("stencil.education.streamProcessor.fix"),
  },
  "generic.scheduler": {
    does: msg("stencil.education.scheduler.does"),
    limits: msg("stencil.education.scheduler.limits"),
    fix: msg("stencil.education.scheduler.fix"),
  },
  "github-actions": {
    does: msg("stencil.education.ciCdDeployer.does"),
    limits: msg("stencil.education.ciCdDeployer.limits"),
    fix: msg("stencil.education.ciCdDeployer.fix"),
  },
  "aws.kinesis": {
    does: msg("stencil.education.awsKinesis.does"),
    limits: msg("stencil.education.awsKinesis.limits"),
    fix: msg("stencil.education.awsKinesis.fix"),
  },
  "generic.event-store": {
    does: msg("stencil.education.partitionedStream.does"),
    limits: msg("stencil.education.partitionedStream.limits"),
    fix: msg("stencil.education.partitionedStream.fix"),
  },
  "generic.topic": {
    does: msg("stencil.education.pubsubTopic.does"),
    limits: msg("stencil.education.pubsubTopic.limits"),
    fix: msg("stencil.education.pubsubTopic.fix"),
  },
  "gcp.pubsub": {
    does: msg("stencil.education.gcpPubsub.does"),
    limits: msg("stencil.education.gcpPubsub.limits"),
    fix: msg("stencil.education.gcpPubsub.fix"),
  },
  "azure.service-bus.topic": {
    does: msg("stencil.education.azureServiceBusTopic.does"),
    limits: msg("stencil.education.azureServiceBusTopic.limits"),
    fix: msg("stencil.education.azureServiceBusTopic.fix"),
  },
  "rabbitmq.exchange": {
    does: msg("stencil.education.rabbitmqExchange.does"),
    limits: msg("stencil.education.rabbitmqExchange.limits"),
    fix: msg("stencil.education.rabbitmqExchange.fix"),
  },
  "generic.queue": {
    does: msg("stencil.education.messageQueue.does"),
    limits: msg("stencil.education.messageQueue.limits"),
    fix: msg("stencil.education.messageQueue.fix"),
  },
  "azure.service-bus.queue": {
    does: msg("stencil.education.azureServiceBusQueue.does"),
    limits: msg("stencil.education.azureServiceBusQueue.limits"),
    fix: msg("stencil.education.azureServiceBusQueue.fix"),
  },
  "azure.storage-queue": {
    does: msg("stencil.education.azureStorageQueue.does"),
    limits: msg("stencil.education.azureStorageQueue.limits"),
    fix: msg("stencil.education.azureStorageQueue.fix"),
  },
  "rabbitmq.queue": {
    does: msg("stencil.education.rabbitmqQueue.does"),
    limits: msg("stencil.education.rabbitmqQueue.limits"),
    fix: msg("stencil.education.rabbitmqQueue.fix"),
  },
  mongodb: {
    does: msg("stencil.education.nosqlStore.does"),
    limits: msg("stencil.education.nosqlStore.limits"),
    fix: msg("stencil.education.nosqlStore.fix"),
  },
  "aws.dynamodb": {
    does: msg("stencil.education.awsDynamodb.does"),
    limits: msg("stencil.education.awsDynamodb.limits"),
    fix: msg("stencil.education.awsDynamodb.fix"),
  },
  "generic.file": {
    does: msg("stencil.education.objectStore.does"),
    limits: msg("stencil.education.objectStore.limits"),
    fix: msg("stencil.education.objectStore.fix"),
  },
  "generic.search-index": {
    does: msg("stencil.education.searchIndex.does"),
    limits: msg("stencil.education.searchIndex.limits"),
    fix: msg("stencil.education.searchIndex.fix"),
  },
  "generic.vector-db": {
    does: msg("stencil.education.vectorStore.does"),
    limits: msg("stencil.education.vectorStore.limits"),
    fix: msg("stencil.education.vectorStore.fix"),
  },
  "generic.warehouse": {
    does: msg("stencil.education.dataWarehouse.does"),
    limits: msg("stencil.education.dataWarehouse.limits"),
    fix: msg("stencil.education.dataWarehouse.fix"),
  },
  kong: {
    does: msg("stencil.education.apiGateway.does"),
    limits: msg("stencil.education.apiGateway.limits"),
    fix: msg("stencil.education.apiGateway.fix"),
  },
  graphql: {
    does: msg("stencil.education.graphqlApi.does"),
    limits: msg("stencil.education.graphqlApi.limits"),
    fix: msg("stencil.education.graphqlApi.fix"),
  },
  "generic.cdn": {
    does: msg("stencil.education.edgeCdn.does"),
    limits: msg("stencil.education.edgeCdn.limits"),
    fix: msg("stencil.education.edgeCdn.fix"),
  },
  "load-balancer": {
    does: msg("stencil.education.loadBalancer.does"),
    limits: msg("stencil.education.loadBalancer.limits"),
    fix: msg("stencil.education.loadBalancer.fix"),
  },
  istio: {
    does: msg("stencil.education.serviceMesh.does"),
    limits: msg("stencil.education.serviceMesh.limits"),
    fix: msg("stencil.education.serviceMesh.fix"),
  },
  "generic.dns": {
    does: msg("stencil.education.dnsRouting.does"),
    limits: msg("stencil.education.dnsRouting.limits"),
    fix: msg("stencil.education.dnsRouting.fix"),
  },
  "generic.adc": {
    does: msg("stencil.education.networkAdc.does"),
    limits: msg("stencil.education.networkAdc.limits"),
    fix: msg("stencil.education.networkAdc.fix"),
  },
  "generic.firewall": {
    does: msg("stencil.education.wafFirewall.does"),
    limits: msg("stencil.education.wafFirewall.limits"),
    fix: msg("stencil.education.wafFirewall.fix"),
  },
  "generic.ngfw": {
    does: msg("stencil.education.ngfwAppliance.does"),
    limits: msg("stencil.education.ngfwAppliance.limits"),
    fix: msg("stencil.education.ngfwAppliance.fix"),
  },
  "generic.router": {
    does: msg("stencil.education.networkForwarding.does"),
    limits: msg("stencil.education.networkForwarding.limits"),
    fix: msg("stencil.education.networkForwarding.fix"),
  },
  datadog: {
    does: msg("stencil.education.telemetrySink.does"),
    limits: msg("stencil.education.telemetrySink.limits"),
    fix: msg("stencil.education.telemetrySink.fix"),
  },
  looker: {
    does: msg("stencil.education.biAnalytics.does"),
    limits: msg("stencil.education.biAnalytics.limits"),
    fix: msg("stencil.education.biAnalytics.fix"),
  },
  "generic.secret-store": {
    does: msg("stencil.education.secretStore.does"),
    limits: msg("stencil.education.secretStore.limits"),
    fix: msg("stencil.education.secretStore.fix"),
  },
  "generic.config-store": {
    does: msg("stencil.education.configStore.does"),
    limits: msg("stencil.education.configStore.limits"),
    fix: msg("stencil.education.configStore.fix"),
  },
  "generic.identity-provider": {
    does: msg("stencil.education.identityProvider.does"),
    limits: msg("stencil.education.identityProvider.limits"),
    fix: msg("stencil.education.identityProvider.fix"),
  },
  "kafka.cluster": {
    does: msg("stencil.education.messagingInfra.does"),
    limits: msg("stencil.education.messagingInfra.limits"),
    fix: msg("stencil.education.messagingInfra.fix"),
  },
  "k8s.deployment": {
    does: msg("stencil.education.clusterDeployment.does"),
    limits: msg("stencil.education.clusterDeployment.limits"),
    fix: msg("stencil.education.clusterDeployment.fix"),
  },
  "client.mobile": {
    does: msg("stencil.education.clientApp.does"),
    limits: msg("stencil.education.clientApp.limits"),
    fix: msg("stencil.education.clientApp.fix"),
  },
  "generic.webhook": {
    does: msg("stencil.education.eventSource.does"),
    limits: msg("stencil.education.eventSource.limits"),
    fix: msg("stencil.education.eventSource.fix"),
  },
  stripe: {
    does: msg("stencil.education.stripeApi.does"),
    limits: msg("stencil.education.stripeApi.limits"),
    fix: msg("stencil.education.stripeApi.fix"),
  },
  "generic.llm": {
    does: msg("stencil.education.modelApi.does"),
    limits: msg("stencil.education.modelApi.limits"),
    fix: msg("stencil.education.modelApi.fix"),
  },
};

/** The guide for `stencilId`: its own, or the one of its product line or family. */
export function stencilEducation(stencilId: string): StencilEducationEntry | undefined {
  const id = educationIdFor(stencilId);
  return id ? STENCIL_EDUCATION[id] : undefined;
}
