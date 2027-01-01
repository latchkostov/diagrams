import { loadOnce, retryOffer } from "../../lib/lazyLoad";
import { notify } from "../../interop/ui/toast";
import { t } from "../../i18n";
import type { DiagramFile } from "../../model/types";
import type { LiveController } from "../controller";

/**
 * What changes the diagram from the live view (a consumer or a dead-letter queue added, a capacity fix applied, inputs
 * saved), and the storm a menu starts, downloads when a panel, callout or menu that offers it opens, or when someone
 * first asks for one.
 *
 * So an edit can run some time after it was asked for, or later still, from Retry. One rule for all of them
 * (`editsFor`): an edit remembers what it was asked for, and runs only while that holds. If not, it is dropped, and
 * the person is told. Another diagram is another Live session, so leaving this one drops what waits (`forgetEdits`);
 * an example that becomes the person's own copy keeps its session, and what waits in it.
 */
type Edits = typeof import("../liveEdits");
let code: Edits | undefined;
const load = loadOnce(() => import("../liveEdits").then((m) => (code = m)));
/** What to do, and whether it may still happen; if not, that tells the person. */
type Asked = { edit: (m: Edits, holds: () => boolean) => void; holds: () => boolean };
/** What waits for the download, by what it does: pressing twice does it once, and different edits all happen. */
const waiting = new Map<string, Asked>();
/** Those whose download failed, each with its Retry. */
const offers = new Map<string, ReturnType<typeof retryOffer>>();

/** What the edits added, until the run takes it. */
const added = new Set<string>();

/** Whether an edit made here, not the person by hand, added any of these since the run last asked. */
export const addedHere = (nodes: DiagramFile["nodes"]) => nodes.filter(({ id }) => added.delete(id)).length > 0;

/** An edit is on offer. A failure stays silent: asking for the edit says so, with Retry. */
export const preloadEdits = () => void load().catch(() => {});

/** Makes the edit once its code is here, if it still holds then. */
function whenHere(id: string, asked: Asked): void {
  const make = (m: Edits, { edit, holds }: Asked) => void (holds() && edit(m, holds));
  offers.get(id)?.withdraw();
  offers.delete(id);
  if (code) return make(code, asked);
  const first = !waiting.has(id);
  waiting.set(id, asked);
  if (!first) return;
  const take = () => {
    const last = waiting.get(id);
    waiting.delete(id);
    return last;
  };
  load().then(
    (m) => {
      const last = take();
      if (last) make(m, last);
    },
    () => {
      const last = take();
      if (!last) return;
      const offer = retryOffer();
      offers.set(id, offer);
      // What no longer holds isn't worth another download, which may fail too and offer Retry again.
      offer.make(() => last.holds() && whenHere(id, last));
    },
  );
}

/** Whether an edit still waits for its download. */
export const editsWaiting = () => waiting.size > 0;

/** Live is left: a download that ends after that changes nothing, and there is nothing to retry. */
export function forgetEdits(): void {
  if (waiting.size) sayDropped();
  waiting.clear();
  added.clear();
  for (const offer of offers.values()) offer.withdraw();
  offers.clear();
}

/** What was asked for is no longer there to do it to. */
export const sayDropped = () => void notify(t("liveSession.askedChanged"));

export interface EditRequest {
  /** What it does, and to what: asked again while it waits, it happens once. */
  id: string;
  /** The components it is about. */
  components: readonly string[];
  /** Whatever else it was asked for: the inputs it saves, the values it changes. */
  state?(): unknown;
}

export interface EditHost {
  controller: Pick<LiveController, "getState">;
  getDiagram(): DiagramFile;
  /** What the person is doing in Live: an edit asked for before presenting, recording or following isn't made during it. */
  view(): unknown;
  /** Slow motion shows a run that must not change. */
  locked(): boolean;
}

/** `holds` is for an edit that waits for more than its code. */
export type AskEdit = (request: EditRequest, edit: Asked["edit"]) => void;

/** The only way to an edit, so that each is held to the rule above. */
export function editsFor(host: EditHost): AskEdit {
  return ({ id, components, state }, edit) => {
    const about = () => {
      const { nodes } = host.getDiagram();
      return JSON.stringify([
        host.controller.getState().simulation?.id ?? null,
        host.view(),
        components.map((c) => nodes.some((n) => n.id === c)),
        state?.(),
      ]);
    };
    const asked = about();
    const holds = () => {
      if (host.locked()) notify(t("planning.slowMotion"));
      else if (about() !== asked) sayDropped();
      else return true;
      return false;
    };
    const make: Asked["edit"] = (m, holds) => {
      const before = new Set(host.getDiagram().nodes.map((n) => n.id));
      edit(m, holds);
      for (const n of host.getDiagram().nodes) if (!before.has(n.id)) added.add(n.id);
    };
    whenHere(id, { edit: make, holds });
  };
}
