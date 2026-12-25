import { msg, type PlainKey } from "../i18n/core";
import type { Stencil } from "../model/types";
import { educationIdFor, type StencilEducationId } from "./educationIds";

export interface StencilEducationSummaryEntry {
  readonly doesKey: PlainKey;
  readonly does: () => string;
}

/**
 * One-line `does` summaries for every education entry. Kept apart from the full `limits`/`fix`
 * prose in `education.ts` so tight surfaces (Add rail tooltips, library tiles, edit-mode hover
 * cards) only require the existing `stencils` catalog and never download `stencilAbout`.
 */
export const STENCIL_EDUCATION_DOES: Readonly<Record<StencilEducationId, StencilEducationSummaryEntry>> = {
  "generic.service": {
    doesKey: "stencil.education.genericService.does",
    does: msg("stencil.education.genericService.does"),
  },
  "aws.api-gateway": {
    doesKey: "stencil.education.awsApiGateway.does",
    does: msg("stencil.education.awsApiGateway.does"),
  },
  "f5.bigip": {
    doesKey: "stencil.education.f5Bigip.does",
    does: msg("stencil.education.f5Bigip.does"),
  },
  "aws.sqs": {
    doesKey: "stencil.education.awsSqs.does",
    does: msg("stencil.education.awsSqs.does"),
  },
  "kafka.topic": {
    doesKey: "stencil.education.kafkaTopic.does",
    does: msg("stencil.education.kafkaTopic.does"),
  },
  postgres: {
    doesKey: "stencil.education.postgres.does",
    does: msg("stencil.education.postgres.does"),
  },
  "redis.cache": {
    doesKey: "stencil.education.redisCache.does",
    does: msg("stencil.education.redisCache.does"),
  },
  "aws.lambda": {
    doesKey: "stencil.education.awsLambda.does",
    does: msg("stencil.education.awsLambda.does"),
  },
  "client.browser": {
    doesKey: "stencil.education.clientBrowser.does",
    does: msg("stencil.education.clientBrowser.does"),
  },
  "generic.external-api": {
    doesKey: "stencil.education.genericExternalApi.does",
    does: msg("stencil.education.genericExternalApi.does"),
  },
  "generic.batch-job": {
    doesKey: "stencil.education.genericBatchJob.does",
    does: msg("stencil.education.genericBatchJob.does"),
  },
  "generic.rate-limiter": {
    doesKey: "stencil.education.genericRateLimiter.does",
    does: msg("stencil.education.genericRateLimiter.does"),
  },
  opentelemetry: {
    doesKey: "stencil.education.opentelemetry.does",
    does: msg("stencil.education.opentelemetry.does"),
  },
  "azure.functions": {
    doesKey: "stencil.education.serverlessFunction.does",
    does: msg("stencil.education.serverlessFunction.does"),
  },
  "generic.saga": {
    doesKey: "stencil.education.workflowOrchestrator.does",
    does: msg("stencil.education.workflowOrchestrator.does"),
  },
  flink: {
    doesKey: "stencil.education.streamProcessor.does",
    does: msg("stencil.education.streamProcessor.does"),
  },
  "generic.scheduler": {
    doesKey: "stencil.education.scheduler.does",
    does: msg("stencil.education.scheduler.does"),
  },
  "github-actions": {
    doesKey: "stencil.education.ciCdDeployer.does",
    does: msg("stencil.education.ciCdDeployer.does"),
  },
  "aws.kinesis": {
    doesKey: "stencil.education.awsKinesis.does",
    does: msg("stencil.education.awsKinesis.does"),
  },
  "generic.event-store": {
    doesKey: "stencil.education.partitionedStream.does",
    does: msg("stencil.education.partitionedStream.does"),
  },
  "generic.topic": {
    doesKey: "stencil.education.pubsubTopic.does",
    does: msg("stencil.education.pubsubTopic.does"),
  },
  "gcp.pubsub": {
    doesKey: "stencil.education.gcpPubsub.does",
    does: msg("stencil.education.gcpPubsub.does"),
  },
  "azure.service-bus.topic": {
    doesKey: "stencil.education.azureServiceBusTopic.does",
    does: msg("stencil.education.azureServiceBusTopic.does"),
  },
  "rabbitmq.exchange": {
    doesKey: "stencil.education.rabbitmqExchange.does",
    does: msg("stencil.education.rabbitmqExchange.does"),
  },
  "generic.queue": {
    doesKey: "stencil.education.messageQueue.does",
    does: msg("stencil.education.messageQueue.does"),
  },
  "azure.service-bus.queue": {
    doesKey: "stencil.education.azureServiceBusQueue.does",
    does: msg("stencil.education.azureServiceBusQueue.does"),
  },
  "azure.storage-queue": {
    doesKey: "stencil.education.azureStorageQueue.does",
    does: msg("stencil.education.azureStorageQueue.does"),
  },
  "rabbitmq.queue": {
    doesKey: "stencil.education.rabbitmqQueue.does",
    does: msg("stencil.education.rabbitmqQueue.does"),
  },
  mongodb: {
    doesKey: "stencil.education.nosqlStore.does",
    does: msg("stencil.education.nosqlStore.does"),
  },
  "aws.dynamodb": {
    doesKey: "stencil.education.awsDynamodb.does",
    does: msg("stencil.education.awsDynamodb.does"),
  },
  "generic.file": {
    doesKey: "stencil.education.objectStore.does",
    does: msg("stencil.education.objectStore.does"),
  },
  "generic.search-index": {
    doesKey: "stencil.education.searchIndex.does",
    does: msg("stencil.education.searchIndex.does"),
  },
  "generic.vector-db": {
    doesKey: "stencil.education.vectorStore.does",
    does: msg("stencil.education.vectorStore.does"),
  },
  "generic.warehouse": {
    doesKey: "stencil.education.dataWarehouse.does",
    does: msg("stencil.education.dataWarehouse.does"),
  },
  kong: {
    doesKey: "stencil.education.apiGateway.does",
    does: msg("stencil.education.apiGateway.does"),
  },
  graphql: {
    doesKey: "stencil.education.graphqlApi.does",
    does: msg("stencil.education.graphqlApi.does"),
  },
  "generic.cdn": {
    doesKey: "stencil.education.edgeCdn.does",
    does: msg("stencil.education.edgeCdn.does"),
  },
  "load-balancer": {
    doesKey: "stencil.education.loadBalancer.does",
    does: msg("stencil.education.loadBalancer.does"),
  },
  istio: {
    doesKey: "stencil.education.serviceMesh.does",
    does: msg("stencil.education.serviceMesh.does"),
  },
  "generic.dns": {
    doesKey: "stencil.education.dnsRouting.does",
    does: msg("stencil.education.dnsRouting.does"),
  },
  "generic.adc": {
    doesKey: "stencil.education.networkAdc.does",
    does: msg("stencil.education.networkAdc.does"),
  },
  "generic.firewall": {
    doesKey: "stencil.education.wafFirewall.does",
    does: msg("stencil.education.wafFirewall.does"),
  },
  "generic.ngfw": {
    doesKey: "stencil.education.ngfwAppliance.does",
    does: msg("stencil.education.ngfwAppliance.does"),
  },
  "generic.router": {
    doesKey: "stencil.education.networkForwarding.does",
    does: msg("stencil.education.networkForwarding.does"),
  },
  datadog: {
    doesKey: "stencil.education.telemetrySink.does",
    does: msg("stencil.education.telemetrySink.does"),
  },
  looker: {
    doesKey: "stencil.education.biAnalytics.does",
    does: msg("stencil.education.biAnalytics.does"),
  },
  "generic.secret-store": {
    doesKey: "stencil.education.secretStore.does",
    does: msg("stencil.education.secretStore.does"),
  },
  "generic.config-store": {
    doesKey: "stencil.education.configStore.does",
    does: msg("stencil.education.configStore.does"),
  },
  "generic.identity-provider": {
    doesKey: "stencil.education.identityProvider.does",
    does: msg("stencil.education.identityProvider.does"),
  },
  "kafka.cluster": {
    doesKey: "stencil.education.messagingInfra.does",
    does: msg("stencil.education.messagingInfra.does"),
  },
  "k8s.deployment": {
    doesKey: "stencil.education.clusterDeployment.does",
    does: msg("stencil.education.clusterDeployment.does"),
  },
  "client.mobile": {
    doesKey: "stencil.education.clientApp.does",
    does: msg("stencil.education.clientApp.does"),
  },
  "generic.webhook": {
    doesKey: "stencil.education.eventSource.does",
    does: msg("stencil.education.eventSource.does"),
  },
  stripe: {
    doesKey: "stencil.education.stripeApi.does",
    does: msg("stencil.education.stripeApi.does"),
  },
  "generic.llm": {
    doesKey: "stencil.education.modelApi.does",
    does: msg("stencil.education.modelApi.does"),
  },
};

/** One-line summary for tight surfaces (hover cards, library tiles, palette tooltips). */
export function stencilEducationSummary(stencil: Stencil, fallback: (s: Stencil) => string): string {
  const id = educationIdFor(stencil.id);
  return id ? STENCIL_EDUCATION_DOES[id].does() : fallback(stencil);
}
