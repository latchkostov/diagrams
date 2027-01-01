import type { BrokerSpec } from "./brokers";

/** Deterministic English for analysis and agent contracts; UI vocabulary is translated at presentation. */
export const englishAssignmentLabel = (spec?: BrokerSpec) => {
  const noun = spec?.assignment ?? "partitions";
  return noun[0].toUpperCase() + noun.slice(1);
};
