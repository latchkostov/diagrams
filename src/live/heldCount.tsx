import type { ReactNode } from "react";
import { tRich } from "../i18n/rich";
import { formatCount } from "./format";

/** The number in a badge's words, in digits that don't move as they change. */
export const monoCount = (chunks: ReactNode) => <b className="mono">{chunks}</b>;

/** A count, as shown and as spoken. */
export const heldValues = (count: number) => ({ count, shown: formatCount(count), b: monoCount });

/**
 * A broker's waiting count in words. A queue's messages are queued; a topic or stream with consumers has lag (per
 * consumer group, the largest shown); one with no consumer has no lag at all, it keeps what's published: "Nobody
 * reads this yet · 297 kept".
 */
export function heldCount(s: { role: string; noConsumer?: boolean }, count: number): ReactNode {
  const values = heldValues(count);
  if (s.role === "queue") return tRich("liveView.queuedCount", values);
  return s.noConsumer ? tRich("liveView.unreadCount", values) : tRich("liveView.lagCount", values);
}
