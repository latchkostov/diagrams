import { flushSync } from "react-dom";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import type { DiagramFile, DiagramNode } from "../model/types";
import { resolveNodeProps } from "../sim/defaults";
import { inferRelation } from "../stencils/relations";
import { stencilRole } from "../stencils/roles";
import { isolate } from "./bidi";
import { entryCandidates } from "./capacityModel";
import { connectedSources, sendsAnything } from "./sending";

// "Nothing is sending traffic yet. [Send traffic into Web app]": what to offer, and the one undoable edit behind it.
// Live's hint and What breaks first? make the same offer. The rate is the default one and made up, so the source says
// so. Never in an exported file (scripts/interactive-viewer.ts), which has no editor.

/** `into`: a new source in front of this component. `from`: this source is there, and its rate is zero. */
export interface TrafficOffer {
  kind: "into" | "from";
  id: string;
  name: string;
  /** The boundary it's in, when another component has the same name. */
  within?: string;
}

const MOST = 3;

/** Where traffic could come from, at most three. None when something sends already, or nothing could take a message. */
export function trafficOffers(d: DiagramFile): TrafficOffer[] {
  if (sendsAnything(d)) return [];
  // A rate of zero, which the default replaces. Not a traffic mix that adds up to zero: its rows are the person's.
  const quiet = connectedSources(d).filter((n) => defaultRate(d, n) > 0);
  const nodes = quiet.length ? quiet.slice(0, MOST) : entrances(d);
  const group = new Map(d.groups?.map((g) => [g.id, g.label.trim()]));
  const named = (n: DiagramNode) => n.label.trim() || n.id;
  return nodes.map((n) => {
    const twin = d.nodes.some((other) => other !== n && named(other) === named(n));
    const within = twin && n.group !== undefined ? group.get(n.group) : undefined;
    return { kind: quiet.length ? "from" : "into", id: n.id, name: named(n), ...(within && { within }) };
  });
}

/** The entrances among what a message from a new source can reach. */
const entrances = (d: DiagramFile) => entryCandidates({ ...d, nodes: d.nodes.filter((n) => reachable(d, n)) });

/**
 * Whether a new source in front of `n` would send: not one that has no part in Live (a Kafka cluster's box), nor one
 * that others only depend on (Prometheus, DNS), whose line would carry nothing.
 */
export function reachable(d: DiagramFile, n: DiagramNode): boolean {
  const role = stencilRole(n.stencil);
  if (role === "source" || role === "none") return false;
  const source = { id: "\0", label: "", stencil: entryStencil(), x: 0, y: 0 };
  const line = { id: "\0", from: source.id, to: n.id, relation: inferRelation(source.stencil, n.stencil) };
  return sendsAnything({ ...d, nodes: [source, n], edges: [line] });
}

/** The first of these that starts traffic in the simulation (a source). */
const ENTRY_STENCILS = ["client.user", "client.browser", "generic.webhook"];
const entryStencil = () => ENTRY_STENCILS.find((x) => stencilRole(x) === "source") ?? ENTRY_STENCILS[0];

/** The normal default rate: what a source sends until someone gives it one. */
const defaultRate = (d: DiagramFile, source: Pick<DiagramNode, "stencil" | "props">) =>
  resolveNodeProps(d, { id: "", label: "", x: 0, y: 0, ...source }, { ratePerSec: undefined }).ratePerSec;

/** A source in front of a component, connected to it. Its id, or null when the editor refused it (and said why). */
export function addSource(editor: EditorApi, targetId: string, sublabel?: string): string | null {
  const target = editor.getNode(targetId);
  if (!target) return null;
  // One gap upstream. Traffic comes from outside, so outside every boundary.
  const spot = editor.nextSpot(targetId, editor.getDiagram().direction === "TB" ? "up" : "left", "outside");
  // Refused (a boundary is collapsed), and said.
  if (!spot) return null;
  const at = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 };
  // Same tick and the creation's own merge key: the node, its label and its edge are one undo step.
  const id = editor.addNode(entryStencil(), at);
  // Refused: nothing to name or connect.
  if (!id) return null;
  editor.updateNode(id, { label: t("liveSession.incomingTraffic"), sublabel }, { merge: `new:${id}` });
  editor.connect(id, targetId);
  return id;
}

/**
 * Makes the offer's edit and says so, with Undo. The source's id, or null when nothing was done: the editor refused it,
 * or it isn't on offer any more (a second press).
 */
export function sendTraffic(editor: EditorApi, offer: TrafficOffer): string | null {
  // Rendered now: the toast's Undo names the newest rendered step.
  const sent = flushSync(() =>
    editor.asOne(() => {
      const d = editor.getDiagram();
      if (!trafficOffers(d).some((o) => o.id === offer.id && o.kind === offer.kind)) return null;
      const added = offer.kind === "into";
      const id = added ? addSource(editor, offer.id, t("trafficOffer.example")) : offer.id;
      if (!id) return null;
      const rate = defaultRate(d, (!added && editor.getNode(id)) || { stencil: entryStencil() });
      // Written down, not left to the default: the number is there to see and to change.
      editor.setNodeProps(
        id,
        { ratePerSec: rate },
        {
          // Its own step: without a name it would join an edit from just before.
          merge: added ? `new:${id}` : `traffic:${id}:${Date.now()}`,
        },
      );
      // A new card is selected, and its properties would open over the messages that were asked for.
      editor.select({});
      return { id, rate };
    }),
  );
  if (!sent) return null;
  const words = { name: isolate(offer.name), rate: sent.rate };
  notify(offer.kind === "into" ? t("trafficOffer.addedInto", words) : t("trafficOffer.sendsFrom", words), {
    action: { label: t("shortcuts.undo"), run: () => editor.undo(), testId: "send-traffic-undo", undoes: true },
  });
  return sent.id;
}
