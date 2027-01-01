import type { StoryMoment } from "../live/storyFacts";

const few: StoryMoment[] = [
  { atMs: 12_000, kind: "slow", node: "partner", factor: 10 },
  { atMs: 14_130, kind: "threads", node: "caller" },
  { atMs: 14_210, kind: "queue", node: "caller" },
  { atMs: 15_020, kind: "retries", from: "caller", to: "partner" },
];
const many: StoryMoment[] = [
  { atMs: 1000, kind: "status", node: "result", status: "down" },
  { atMs: 4000, kind: "status", node: "result", status: "up" },
  { atMs: 6000, kind: "fail", node: "partner", rate: 0.1 },
  { atMs: 9000, kind: "fail", node: "partner", rate: 0 },
  ...few,
  { atMs: 65_000, kind: "slow", node: "partner", factor: 1 },
];
export const runStoryViews: Record<string, { title: string; moments?: StoryMoment[]; long?: true; words?: true }> = {
  retries: { title: "Four lines", moments: few },
  many: { title: "More than six", moments: many },
  long: { title: "Long names", moments: few, long: true },
  words: { title: "Lines that can't be jumped to", moments: few, words: true },
  healthy: { title: "Nothing to tell", moments: [] },
  failed: { title: "Couldn't be played again" },
};
