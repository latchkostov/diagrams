import { t } from "../i18n";
import { formatNumber } from "../i18n/number";
import type { DiagramFile } from "../model/types";
import { isolate } from "./bidi";
import type { StoryEvent } from "./storyFacts";

/** One moment of a run, in words: what was measured, and never why. */
export function storyWords(event: StoryEvent, diagram: DiagramFile): string {
  const named = (id: string) => isolate(diagram.nodes.find((n) => n.id === id)?.label || id);
  switch (event.kind) {
    case "status": {
      const name = named(event.node);
      if (event.status === "up") return t("runStory.up", { name });
      if (event.status === "down")
        return event.start ? t("runStory.downAtStart", { name }) : t("runStory.down", { name });
      return t("runStory.paused", { name });
    }
    case "boundary": {
      const name = isolate(diagram.groups?.find((g) => g.id === event.boundary)?.label || event.boundary);
      return event.down ? t("runStory.down", { name }) : t("runStory.boundaryUp", { name });
    }
    case "slow": {
      const params = { name: named(event.node), factor: event.factor };
      if (event.factor === 1) return t("runStory.slowEnds", params);
      return event.again ? t("runStory.slowAgain", params) : t("runStory.slow", params);
    }
    case "fail": {
      const params = { name: named(event.node), percent: formatNumber(event.rate * 100) };
      return event.rate ? t("runStory.fail", params) : t("runStory.failEnds", params);
    }
    case "link": {
      const edge = diagram.edges.find((e) => e.id === event.edge);
      const params = { from: named(edge?.from ?? event.edge), to: named(edge?.to ?? event.edge) };
      return event.cut ? t("runStory.cut", params) : t("runStory.reconnected", params);
    }
    case "purge":
      return event.part
        ? t("runStory.purgePart", { name: named(event.node) })
        : t("runStory.purge", { name: named(event.node) });
    case "release":
      return t("runStory.release", { name: named(event.node) });
    case "join":
      return t("runStory.join", { name: named(event.node) });
    case "threads":
      return t("runStory.threads", { name: named(event.node) });
    case "queue":
      return t("runStory.queue", { name: named(event.node) });
    case "retries":
      return t("runStory.retries", { from: named(event.from), to: named(event.to) });
  }
}
