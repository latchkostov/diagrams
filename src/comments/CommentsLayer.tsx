import "../styles/comments.css";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore, useStoreApi, ViewportPortal, type ReactFlowState } from "@xyflow/react";
import type { CommentsProps } from "../canvas/comments/CommentsHost";
import { commentsPanel, useCommentsPanel, type CommentSpot } from "../canvas/comments/panel";
import { useAllRoutes, useRoutingOptions } from "../canvas/edges/useEdgeRoute";
import type { EdgeRoute } from "../canvas/geometry/router";
import { GROUP_PREFIX, type DiagramFlowEdge, type FlowNode } from "../canvas/types";
import { Icon } from "../components/Icon";
import { t, useLocale } from "../i18n";
import { notify } from "../interop/ui/toast";
import { shownThreads } from "../model/comments";
import type { CommentThread } from "../model/types";
import { CommentsList } from "./CommentsList";
import { draftKey, draftStore, useLocalComments } from "./local";
import { DOTS_BELOW, markPlace, marks, type Mark, type MarkItem } from "./marks";
import { isolate, sameThings, thingsOf, type Thing } from "./names";
import { ThreadPopover } from "./ThreadPopover";
import { whatIsSaid } from "./threads";

type Routes = ReadonlyMap<string, EdgeRoute>;
const NO_ROUTES: Routes = new Map();
const isRtl = () => document.documentElement.dir === "rtl";

/** The drawn connections, followed only while something here is on one: they change with every drag. */
function WithRoutes({ children }: { children(routes: Routes): ReactNode }) {
  return children(useAllRoutes(useRoutingOptions()));
}
const withRoutes = (needed: boolean, draw: (routes: Routes) => ReactNode) =>
  needed ? <WithRoutes>{draw}</WithRoutes> : draw(NO_ROUTES);

/** Everything comments can be on, read again only when something was added, removed or renamed. */
function useThings(nodes: readonly FlowNode[], edges: readonly DiagramFlowEdge[]) {
  const read = () => ({ nodes, edges, things: thingsOf(nodes, edges) });
  const [now, setNow] = useState(read);
  if (now.edges === edges && sameThings(now.nodes, nodes)) return now.things;
  const next = read();
  setNow(next);
  return next.things;
}

/** The review comments' markers, the open conversation and the list (docs/research/review-comments.md). */
export function CommentsLayer({ comments, nodes, edges, editor, documentId, room, summary }: CommentsProps) {
  useLocale();
  const drafted = useLocalComments();
  const { open: asked, list, write } = useCommentsPanel();
  const store = useStoreApi();
  const routesNow = useRef(NO_ROUTES);
  const things = useThings(nodes, edges);
  const threads = useMemo(() => shownThreads(comments), [comments]);
  const byId = useMemo(() => new Map(threads.map((th) => [th.id, th])), [threads]);
  const desk = useMemo(() => ({ editor, room: !!room }), [editor, room]);
  // An answer waits in its conversation, which the list shows; one whose conversation is gone waits on its own.
  const waiting = useMemo(
    () => draftStore.waiting(documentId).filter((d) => !("thread" in d.spot && byId.has(d.spot.thread))),
    [documentId, byId, drafted], // eslint-disable-line react-hooks/exhaustive-deps -- `drafted` says the store changed.
  );

  // While boundaries are collapsed, a place on screen is none in the diagram: what's written there is about all of it,
  // unless it began at a real one.
  const elsewhere = !!summary && !!asked && "x" in asked;
  const open: CommentSpot | undefined = elsewhere
    ? (waiting.find((d) => "x" in d.spot)?.spot ?? { whole: true })
    : asked;
  useEffect(() => {
    if (elsewhere && open !== asked) commentsPanel.show(open);
  });

  const { items, on, isLine } = useMemo(() => {
    const lines = new Set(summary?.drawnAs.values());
    /** What stands for a thing on the canvas: itself, or the card it's in. */
    const drawn = ({ flowId, from }: Thing) => {
      if (!summary) return flowId;
      const card = summary.cardOf.get(from ?? flowId);
      return (from && summary.drawnAs.get(flowId)) || (card === undefined ? flowId : GROUP_PREFIX + card);
    };
    const onOf = (target: string | undefined, x?: number, y?: number): MarkItem["on"] | undefined => {
      const thing = target === undefined ? undefined : things.get(target);
      if (thing) return drawn(thing);
      return target === undefined && !summary && x !== undefined && y !== undefined ? { x, y } : undefined;
    };
    const on = (spot: CommentSpot) => {
      if ("target" in spot) return onOf(spot.target);
      if ("x" in spot) return onOf(undefined, spot.x, spot.y);
      const th = "thread" in spot ? byId.get(spot.thread) : undefined;
      return th && onOf(th.target, th.x, th.y);
    };
    // One marker for each thing and each place with open threads, or with a new comment that wasn't sent.
    const items: MarkItem[] = [];
    const byThing = new Map<string, string[]>();
    for (const th of threads) {
      if (th.status?.resolved) continue;
      const at = onOf(th.target, th.x, th.y);
      if (!at) continue;
      const here = th.target === undefined ? undefined : byThing.get(th.target);
      if (here) {
        here.push(th.id);
        continue;
      }
      const ids = [th.id];
      if (th.target !== undefined) byThing.set(th.target, ids);
      items.push({ spot: th.target === undefined ? { thread: th.id } : { target: th.target }, on: at, threads: ids });
    }
    for (const { key, spot } of waiting) {
      const at = on(spot);
      if (at && !("target" in spot && byThing.has(spot.target))) items.push({ spot, on: at, threads: [], draft: key });
    }
    const isLine = (at: MarkItem["on"] | undefined) =>
      typeof at === "string" && (summary ? lines.has(at) : things.get(at)?.from !== undefined);
    return { items, on, isLine };
  }, [threads, byId, things, waiting, summary]);

  const titleOf = (spot: CommentSpot): string => {
    const th = "thread" in spot ? byId.get(spot.thread) : undefined;
    const target = "target" in spot ? spot.target : th?.target;
    if (target !== undefined) {
      const thing = things.get(target);
      if (thing) return thing.name;
      const was = th?.targetName ?? waiting.find((d) => d.key === draftKey(spot))?.name;
      return was ? t("comments.gone", { name: isolate(was) }) : t("comments.goneUnnamed");
    }
    if ("thread" in spot && !th) return t("comments.wasDeleted");
    return "x" in spot || th?.x !== undefined ? t("comments.onCanvas") : t("comments.onDiagram");
  };

  useDeletedNotice(threads, things);

  const thread = open && "thread" in open ? byId.get(open.thread) : undefined;
  const target = open && "target" in open ? open.target : undefined;
  // What it's about went: deleted here or in the room, or undone.
  const gone = !!open && (("thread" in open && !thread) || (target !== undefined && !things.has(target)));
  const about = target === undefined ? [] : threads.filter((th) => th.target === target);
  // Then there's nothing to show, but for what someone was writing.
  const shut =
    !!open &&
    (gone || (!write && !thread && !about.length)) &&
    !waiting.some((d) => d.key === draftKey(open) && whatIsSaid(d.text));
  useEffect(() => {
    if (shut) commentsPanel.closeThread();
  }, [shut]);

  return (
    <>
      {withRoutes(
        items.some((i) => isLine(i.on)),
        (routes) => (
          <Markers items={items} routes={routes} seenRef={routesNow} titleOf={titleOf} />
        ),
      )}
      {list && (
        <CommentsList
          threads={threads}
          only={list === true ? undefined : list}
          titleOf={titleOf}
          placeOf={(spot) => {
            const at = on(spot);
            return at === undefined ? undefined : markPlace(store.getState(), routesNow.current, at, isRtl());
          }}
          waiting={waiting}
          desk={desk}
          write={write}
          documentId={documentId}
        />
      )}
      {open &&
        !shut &&
        withRoutes(isLine(on(open)), (routes) => (
          <ThreadPopover
            key={draftKey(open)}
            spot={open}
            title={titleOf(open)}
            on={on(open)}
            threads={thread ? [thread] : about.filter((th) => !th.status?.resolved)}
            resolved={about.flatMap((th) => (th.status?.resolved ? th.id : []))}
            place={
              thread
                ? undefined
                : gone || !target
                  ? "x" in open
                    ? open
                    : {}
                  : { target, targetName: things.get(target)?.name }
            }
            gone={gone}
            write={write}
            desk={desk}
            documentId={documentId}
            alias={room?.alias}
            routes={routes}
          />
        ))}
    </>
  );
}

const zoomOf = (s: ReactFlowState) => s.transform[2];
const nodesOf = (s: ReactFlowState) => s.nodes;

function Markers({
  items,
  routes,
  seenRef,
  titleOf,
}: {
  items: readonly MarkItem[];
  routes: Routes;
  /** Where the connections are now, for whoever goes to one. */
  seenRef: { current: Routes };
  titleOf(spot: CommentSpot): string;
}) {
  useEffect(() => {
    seenRef.current = routes;
  }, [seenRef, routes]);
  const store = useStoreApi();
  // They move with the canvas by themselves: only a new zoom, or things that moved, need another look.
  const zoom = useStore(zoomOf);
  const nodes = useStore(nodesOf);
  const rtl = isRtl();
  const drawn = useMemo(
    () => marks(store.getState(), routes, items, rtl),
    [store, routes, items, rtl, zoom, nodes], // eslint-disable-line react-hooks/exhaustive-deps -- What marks() reads of the store.
  );
  return (
    <ViewportPortal>
      <div className={zoom < DOTS_BELOW ? "comment-markers is-far" : "comment-markers"} data-testid="comment-markers">
        {drawn.map((m) => (
          <CommentMarker key={m.id} mark={m} name={m.spots.length === 1 ? titleOf(m.spots[0]) : undefined} />
        ))}
      </div>
    </ViewportPortal>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** A marker: the same size at every zoom, or a dot (comments.css). For the canvas and the Lab. */
export const CommentMarker = memo(
  function CommentMarker({ mark: m, name }: { mark: Mark; name?: string }) {
    const count = m.threads.length;
    const drafts = m.drafts.length;
    const label =
      name === undefined
        ? count
          ? drafts
            ? t("comments.markerMixed", { count, drafts })
            : t("comments.markerSeveral", { count })
          : t("comments.markerDrafts", { count: drafts })
        : count
          ? t("comments.marker", { name: isolate(name), count })
          : t("comments.markerDraft", { name: isolate(name) });
    return (
      <button
        type="button"
        className={count ? "comment-marker" : "comment-marker is-draft"}
        style={{
          transform: `translate(${m.x}px, ${m.y}px) scale(calc(1 / var(--rf-zoom, 1))) translate(var(--mark-x), var(--mark-y))`,
        }}
        // In Tab order they'd come after the whole diagram; M on the thing and the list are the keyboard's ways here.
        tabIndex={-1}
        title={label}
        aria-label={label}
        data-testid={`comment-marker-${m.id}`}
        onClick={(e) => {
          e.stopPropagation();
          if (m.spots.length === 1) commentsPanel.show(m.spots[0]);
          else commentsPanel.showList([...m.threads, ...m.drafts]);
        }}
      >
        <span className="comment-marker-ink">
          {(count || drafts) > 1 ? count || drafts : <Icon name="comment" size={13} />}
        </span>
      </button>
    );
  },
  (a, b) =>
    a.name === b.name &&
    a.mark.x === b.mark.x &&
    a.mark.y === b.mark.y &&
    sameList(a.mark.threads, b.mark.threads) &&
    sameList(a.mark.drafts, b.mark.drafts),
);

/** A thing with comments was deleted: they aren't gone, and this says where they are. */
function useDeletedNotice(threads: readonly CommentThread[], things: ReadonlyMap<string, Thing>) {
  const before = useRef(things);
  useEffect(() => {
    const was = before.current;
    before.current = things;
    if (was === things) return;
    const lost = threads.filter((th) => th.target !== undefined && was.has(th.target) && !things.has(th.target));
    if (!lost.length) return;
    notify(t("comments.kept", { count: lost.length }), {
      action: {
        label: t("comments.show"),
        run: () => commentsPanel.showList(lost.map((th) => th.id)),
        testId: "comments-kept-show",
      },
    });
  }, [threads, things]);
}
