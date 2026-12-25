import "../styles/comments.css";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useStore, useStoreApi, ViewportPortal, type ReactFlowState } from "@xyflow/react";
import type { CommentsProps } from "../canvas/comments/CommentsHost";
import { commentsPanel, useCommentsPanel, type CommentSpot } from "../canvas/comments/panel";
import { useAllRoutes, useRoutingOptions } from "../canvas/edges/useEdgeRoute";
import type { EdgeRoute } from "../canvas/geometry/router";
import { Icon } from "../components/Icon";
import { t, useLocale } from "../i18n";
import { notify } from "../interop/ui/toast";
import { shownThreads } from "../model/comments";
import type { CommentThread } from "../model/types";
import { CommentsList } from "./CommentsList";
import { draftKey, draftStore, useLocalComments } from "./local";
import { markPlace, marks, sameMarks, type Mark, type MarkItem } from "./marks";
import { thingsOf, type Thing } from "./names";
import { ThreadPopover } from "./ThreadPopover";

type Routes = ReadonlyMap<string, EdgeRoute>;
const NO_ROUTES: Routes = new Map();
const same = (id: string) => id;

/** The drawn connections, followed only while something here is on one: they change with every drag. */
function WithRoutes({ children }: { children(routes: Routes): ReactNode }) {
  return children(useAllRoutes(useRoutingOptions()));
}
const withRoutes = (needed: boolean, draw: (routes: Routes) => ReactNode) =>
  needed ? <WithRoutes>{draw}</WithRoutes> : draw(NO_ROUTES);

/** The review comments' markers, the open conversation and the list (docs/research/review-comments.md). */
export function CommentsLayer({ comments, nodes, edges, editor, documentId, room, drawnAs = same }: CommentsProps) {
  useLocale();
  useLocalComments();
  const { open, list } = useCommentsPanel();
  const store = useStoreApi();
  const routesNow = useRef(NO_ROUTES);
  const things = useMemo(() => thingsOf(nodes, edges), [nodes, edges]);
  const threads = useMemo(() => shownThreads(comments), [comments]);
  const byId = useMemo(() => new Map(threads.map((th) => [th.id, th])), [threads]);
  const waiting = draftStore.waiting(documentId);

  const onOf = (target: string | undefined, x?: number, y?: number): MarkItem["on"] | undefined => {
    const thing = target === undefined ? undefined : things.get(target);
    return thing
      ? drawnAs(thing.flowId)
      : target === undefined && x !== undefined && y !== undefined
        ? { x, y }
        : undefined;
  };
  const on = (spot: CommentSpot) => {
    if ("target" in spot) return onOf(spot.target);
    if ("x" in spot) return spot;
    const th = byId.get(spot.thread);
    return th && onOf(th.target, th.x, th.y);
  };
  const titleOf = (spot: CommentSpot): string => {
    const th = "thread" in spot ? byId.get(spot.thread) : undefined;
    const target = "target" in spot ? spot.target : th?.target;
    if (target === undefined)
      return "x" in spot || th?.x !== undefined ? t("comments.onCanvas") : t("comments.onDiagram");
    return things.get(target)?.name ?? t("comments.gone", { name: th?.targetName ?? target });
  };

  // One marker for each thing and each place with open threads, or with a new comment that wasn't sent.
  const items: MarkItem[] = [];
  const byThing = new Map<string, CommentThread[]>();
  for (const th of threads) {
    if (th.status?.resolved) continue;
    const at = onOf(th.target, th.x, th.y);
    if (!at) continue;
    if (th.target === undefined) items.push({ spot: { thread: th.id }, on: at, threads: [th.id] });
    else byThing.set(th.target, [...(byThing.get(th.target) ?? []), th]);
  }
  for (const [target, list] of byThing)
    items.push({ spot: { target }, on: onOf(target)!, threads: list.map((th) => th.id) });
  for (const spot of waiting) {
    const at = on(spot);
    if (at && !("target" in spot && byThing.has(spot.target))) items.push({ spot, on: at, threads: [], draft: true });
  }

  useDeletedNotice(threads, things);

  const thread = open && "thread" in open ? byId.get(open.thread) : undefined;
  const target = open && "target" in open ? open.target : undefined;
  // What it showed went: deleted here or in the room, or undone.
  const lost = !!open && (("thread" in open && !thread) || (target !== undefined && !things.has(target)));
  useEffect(() => {
    if (lost) commentsPanel.closeThread();
  }, [lost]);
  const about = target === undefined ? [] : threads.filter((th) => th.target === target);
  const isEdge = (at: MarkItem["on"] | undefined) => typeof at === "string" && !!things.get(at)?.edge;
  const placeOf = (spot: CommentSpot) => {
    const at = on(spot);
    return at === undefined ? undefined : markPlace(store.getState(), routesNow.current, at);
  };

  return (
    <>
      {withRoutes(
        items.some((i) => isEdge(i.on)),
        (routes) => (
          <Markers items={items} routes={routes} seenRef={routesNow} titleOf={titleOf} />
        ),
      )}
      {list && (
        <CommentsList
          threads={threads}
          only={list === true ? undefined : list}
          titleOf={titleOf}
          placeOf={placeOf}
          waiting={waiting}
          editor={editor}
          documentId={documentId}
        />
      )}
      {open &&
        !lost &&
        withRoutes(isEdge(on(open)), (routes) => (
          <ThreadPopover
            key={draftKey(open)}
            spot={open}
            title={titleOf(open)}
            on={on(open)}
            threads={thread ? [thread] : about.filter((th) => !th.status?.resolved)}
            resolved={about.flatMap((th) => (th.status?.resolved ? th.id : []))}
            place={
              target !== undefined ? { target, targetName: things.get(target)?.name } : "x" in open ? open : undefined
            }
            editor={editor}
            documentId={documentId}
            alias={room?.alias}
            routes={routes}
          />
        ))}
    </>
  );
}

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
  const drawn = useStore((s: ReactFlowState) => marks(s, routes, items), sameMarks);
  return (
    <ViewportPortal>
      <div className="comment-markers" data-testid="comment-markers">
        {drawn.map((m) => (
          <CommentMarker key={m.id} mark={m} name={m.spots.length === 1 ? titleOf(m.spots[0]) : undefined} />
        ))}
      </div>
    </ViewportPortal>
  );
}

/** A marker: the same size at every zoom. For the canvas and the Lab. */
export function CommentMarker({ mark: m, name }: { mark: Mark; name?: string }) {
  const count = m.threads.length;
  const label =
    name === undefined
      ? t("comments.markerSeveral", { count })
      : count
        ? t("comments.marker", { name, count })
        : t("comments.markerDraft", { name });
  return (
    <button
      type="button"
      className={count ? "comment-marker" : "comment-marker is-draft"}
      style={{ transform: `translate(${m.x}px, ${m.y}px) scale(calc(1 / var(--rf-zoom, 1))) translate(-50%, -78%)` }}
      // In Tab order they'd come after the whole diagram; M on the thing and the list are the keyboard's ways here.
      tabIndex={-1}
      title={label}
      aria-label={label}
      data-testid={`comment-marker-${m.id}`}
      onClick={(e) => {
        e.stopPropagation();
        if (m.spots.length === 1 || !count) commentsPanel.show(m.spots[0]);
        else commentsPanel.showList(m.threads);
      }}
    >
      <span className="comment-marker-ink">{count > 1 ? count : <Icon name="comment" size={13} />}</span>
    </button>
  );
}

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
