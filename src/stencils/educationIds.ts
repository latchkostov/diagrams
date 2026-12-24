import { baseStencilId } from "./vendorParents";

/**
 * Base stencil ids that ship with built-in education entries (P8 first ten).
 * Kept tiny and free of i18n prose so surfaces like the inspector can decide whether
 * to render a collapsed About section without downloading education text upfront.
 */
export const STENCIL_EDUCATION_IDS = [
  "generic.service",
  "aws.api-gateway",
  "f5.bigip",
  "aws.sqs",
  "kafka.topic",
  "postgres",
  "redis.cache",
  "aws.lambda",
  "client.browser",
  "generic.external-api",
] as const;

export type StencilEducationId = (typeof STENCIL_EDUCATION_IDS)[number];

const EDUCATION_ID_SET: ReadonlySet<string> = new Set(STENCIL_EDUCATION_IDS);

/** Whether `stencilId` (or its inherited base stencil) has an education entry. */
export function hasStencilEducation(stencilId: string): boolean {
  return EDUCATION_ID_SET.has(baseStencilId(stencilId));
}
