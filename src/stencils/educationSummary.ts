import { msg } from "../i18n/core";
import type { Stencil } from "../model/types";
import { baseStencilId } from "./vendorParents";

/**
 * The guides that describe one component closely enough to stand in for its description. The other guides cover a whole
 * family ("Holds messages until a consumer takes them"), so their stencils keep their own description on tiles,
 * tooltips and hover cards. These few come with the `stencils` catalog; the rest of the guides are in `education.ts`.
 */
export const STENCIL_SUMMARIES = {
  "generic.service": msg("stencil.education.genericService.does"),
  "aws.api-gateway": msg("stencil.education.awsApiGateway.does"),
  "f5.bigip": msg("stencil.education.f5Bigip.does"),
  "aws.sqs": msg("stencil.education.awsSqs.does"),
  "kafka.topic": msg("stencil.education.kafkaTopic.does"),
  postgres: msg("stencil.education.postgres.does"),
  "redis.cache": msg("stencil.education.redisCache.does"),
  "aws.lambda": msg("stencil.education.awsLambda.does"),
  "client.browser": msg("stencil.education.clientBrowser.does"),
  "generic.external-api": msg("stencil.education.genericExternalApi.does"),
} as const;

/** One line about `stencil` for library tiles, Add rail tooltips and hover cards. */
export function stencilEducationSummary(stencil: Stencil, fallback: (s: Stencil) => string): string {
  const base = baseStencilId(stencil.id);
  return Object.hasOwn(STENCIL_SUMMARIES, base)
    ? STENCIL_SUMMARIES[base as keyof typeof STENCIL_SUMMARIES]()
    : fallback(stencil);
}
