import { msg, type PlainKey } from "../i18n/core";
import type { Stencil } from "../model/types";
import type { StencilEducationId } from "./educationIds";
import { baseStencilId } from "./vendorParents";

export interface StencilEducationEntry {
  readonly doesKey: PlainKey;
  readonly limitsKey: PlainKey;
  readonly fixKey: PlainKey;
  readonly does: () => string;
  readonly limits: () => string;
  readonly fix: () => string;
}

/**
 * Shared, lazily loaded education entries for the first ten stencils (P8).
 * Keys live in the optional `stencils` i18n bucket; only surfaces that declare
 * `surfaceCatalogs(["stencils"])` import this module.
 */
export const STENCIL_EDUCATION: Readonly<Record<StencilEducationId, StencilEducationEntry>> = {
  "generic.service": {
    doesKey: "stencil.education.genericService.does",
    limitsKey: "stencil.education.genericService.limits",
    fixKey: "stencil.education.genericService.fix",
    does: msg("stencil.education.genericService.does"),
    limits: msg("stencil.education.genericService.limits"),
    fix: msg("stencil.education.genericService.fix"),
  },
  "aws.api-gateway": {
    doesKey: "stencil.education.awsApiGateway.does",
    limitsKey: "stencil.education.awsApiGateway.limits",
    fixKey: "stencil.education.awsApiGateway.fix",
    does: msg("stencil.education.awsApiGateway.does"),
    limits: msg("stencil.education.awsApiGateway.limits"),
    fix: msg("stencil.education.awsApiGateway.fix"),
  },
  "f5.bigip": {
    doesKey: "stencil.education.f5Bigip.does",
    limitsKey: "stencil.education.f5Bigip.limits",
    fixKey: "stencil.education.f5Bigip.fix",
    does: msg("stencil.education.f5Bigip.does"),
    limits: msg("stencil.education.f5Bigip.limits"),
    fix: msg("stencil.education.f5Bigip.fix"),
  },
  "aws.sqs": {
    doesKey: "stencil.education.awsSqs.does",
    limitsKey: "stencil.education.awsSqs.limits",
    fixKey: "stencil.education.awsSqs.fix",
    does: msg("stencil.education.awsSqs.does"),
    limits: msg("stencil.education.awsSqs.limits"),
    fix: msg("stencil.education.awsSqs.fix"),
  },
  "kafka.topic": {
    doesKey: "stencil.education.kafkaTopic.does",
    limitsKey: "stencil.education.kafkaTopic.limits",
    fixKey: "stencil.education.kafkaTopic.fix",
    does: msg("stencil.education.kafkaTopic.does"),
    limits: msg("stencil.education.kafkaTopic.limits"),
    fix: msg("stencil.education.kafkaTopic.fix"),
  },
  postgres: {
    doesKey: "stencil.education.postgres.does",
    limitsKey: "stencil.education.postgres.limits",
    fixKey: "stencil.education.postgres.fix",
    does: msg("stencil.education.postgres.does"),
    limits: msg("stencil.education.postgres.limits"),
    fix: msg("stencil.education.postgres.fix"),
  },
  "redis.cache": {
    doesKey: "stencil.education.redisCache.does",
    limitsKey: "stencil.education.redisCache.limits",
    fixKey: "stencil.education.redisCache.fix",
    does: msg("stencil.education.redisCache.does"),
    limits: msg("stencil.education.redisCache.limits"),
    fix: msg("stencil.education.redisCache.fix"),
  },
  "aws.lambda": {
    doesKey: "stencil.education.awsLambda.does",
    limitsKey: "stencil.education.awsLambda.limits",
    fixKey: "stencil.education.awsLambda.fix",
    does: msg("stencil.education.awsLambda.does"),
    limits: msg("stencil.education.awsLambda.limits"),
    fix: msg("stencil.education.awsLambda.fix"),
  },
  "client.browser": {
    doesKey: "stencil.education.clientBrowser.does",
    limitsKey: "stencil.education.clientBrowser.limits",
    fixKey: "stencil.education.clientBrowser.fix",
    does: msg("stencil.education.clientBrowser.does"),
    limits: msg("stencil.education.clientBrowser.limits"),
    fix: msg("stencil.education.clientBrowser.fix"),
  },
  "generic.external-api": {
    doesKey: "stencil.education.genericExternalApi.does",
    limitsKey: "stencil.education.genericExternalApi.limits",
    fixKey: "stencil.education.genericExternalApi.fix",
    does: msg("stencil.education.genericExternalApi.does"),
    limits: msg("stencil.education.genericExternalApi.limits"),
    fix: msg("stencil.education.genericExternalApi.fix"),
  },
};

/** Look up education content for `stencilId`, falling back to its inherited base stencil when applicable. */
export function stencilEducation(stencilId: string): StencilEducationEntry | undefined {
  const base = baseStencilId(stencilId);
  return Object.hasOwn(STENCIL_EDUCATION, base) ? STENCIL_EDUCATION[base as StencilEducationId] : undefined;
}

/** One-line summary for tight surfaces (hover cards, library tiles): `does` when present, else the catalog fallback. */
export function stencilEducationSummary(stencil: Stencil, fallback: (s: Stencil) => string): string {
  return stencilEducation(stencil.id)?.does() ?? fallback(stencil);
}
