import type { Status } from "./compare";

/** The sign tells a change apart without its colour; so do the outlines on the canvas (compare.css). */
const SIGNS: Record<Status, string> = {
  added: "M8 3.5v9M3.5 8h9",
  removed: "M3.5 8h9",
  changed: "M3 9.5C4.2 6.7 6 6.4 8 8s3.8 1.3 5-1.5",
  moved: "M3 8h9.5M9 4.5 12.5 8 9 11.5",
  unseen: "M5.5 6a2.6 2.6 0 1 1 3.7 2.4C8.3 8.8 8 9.2 8 10M8 12.6v.1",
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <span className="cmp-badge" data-status={status} aria-hidden>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4">
        <path d={SIGNS[status]} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
