import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useStoreApi } from "@xyflow/react";
import { useCameraController } from "../canvas/camera";
import { commentsPanel, type CommentSpot } from "../canvas/comments/panel";
import { useInteraction } from "../canvas/interaction/context";
import { Icon } from "../components/Icon";
import { actionRegistry } from "../editor/actions";
import { t } from "../i18n";
import { formatAgo } from "../i18n/relativeTime";
import { usePhone } from "../lib/usePhone";
import { saidIn } from "../model/comments";
import type { CommentThread } from "../model/types";
import { removeAll, type Desk } from "./commands";
import { draftKey, draftStore, useLocalComments, type Waiting } from "./local";
import { coveredBy } from "./marks";
import { AuthorName } from "./ThreadPopover";
import { whatIsSaid } from "./threads";

const SAVE_WITHOUT = "file.export-without-comments";
const lastTime = (th: CommentThread) => th.messages.at(-1)!.time;
const byLatest = (a: CommentThread, b: CommentThread) => {
  const [x, y] = [lastTime(a), lastTime(b)];
  return x === y ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : x < y ? 1 : -1;
};

/** All threads, open ones first: what's to be done, also for things that are gone or hidden. */
export function CommentsList({
  threads,
  only,
  titleOf,
  placeOf,
  waiting,
  desk,
  write,
  documentId,
}: {
  threads: readonly CommentThread[];
  only?: readonly string[];
  titleOf(spot: CommentSpot): string;
  /** Where a thread's marker is, if it has one. */
  placeOf(spot: CommentSpot): { x: number; y: number } | undefined;
  waiting: readonly Waiting[];
  desk: Desk;
  /** Whether they can be written here, not only read. */
  write: boolean;
  documentId: string;
}) {
  useLocalComments();
  const phone = usePhone();
  const interaction = useInteraction();
  const camera = useCameraController();
  const store = useStoreApi();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useId();
  const listed = threads.filter((th) => !only || only.includes(th.id)).sort(byLatest);
  const unsent = waiting.filter((d) => !only || only.includes(d.key));
  const open = listed.filter((th) => !th.status?.resolved);
  const done = listed.filter((th) => th.status?.resolved);
  const save = actionRegistry.list().find((a) => a.id === SAVE_WITHOUT);

  const close = () => {
    commentsPanel.closeList();
    interaction?.dispatch({
      type: "dialog.closed",
      dialog: "comments",
      opener: opener.current?.isConnected ? opener.current : null,
    });
  };
  const closeRef = useRef(close);
  useLayoutEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && !panel.current?.contains(at)) opener.current = at;
    panel.current?.focus({ preventScroll: true });
    return interaction?.attachEscape(() => {
      closeRef.current();
      return true;
    });
  }, [interaction]);

  const goTo = (spot: CommentSpot) => {
    const at = placeOf(spot);
    if (at) {
      // To the middle of what the list leaves free.
      const { width, transform } = store.getState();
      const { left, right } = coveredBy(!phone, document.documentElement.dir === "rtl", width);
      camera?.goTo({ x: at.x - (left - right) / 2 / Math.max(transform[2], 0.9), y: at.y });
    }
    commentsPanel.show(spot);
    if (phone) commentsPanel.closeList();
  };
  const row = (th: CommentThread) => {
    const said = saidIn(th);
    const answering = !!whatIsSaid(draftStore.get(documentId, draftKey({ thread: th.id })) ?? "");
    return (
      <li key={th.id}>
        <button
          type="button"
          className="comment-row"
          onClick={() => goTo({ thread: th.id })}
          data-testid="comment-row"
          data-thread={th.id}
        >
          <span className="comment-row-head">
            <strong dir="auto">{titleOf({ thread: th.id })}</strong>
            <time dateTime={lastTime(th)}>{formatAgo(Date.parse(lastTime(th)))}</time>
          </span>
          <span className="comment-row-text" dir="auto">
            <AuthorName by={said[0].by} /> {said[0].text}
          </span>
          {(said.length > 1 || answering) && (
            <span className="comment-row-tags">
              {said.length > 1 && <span>{t("comments.replies", { count: said.length - 1 })}</span>}
              {answering && <span className="comment-tag">{t("comments.draft")}</span>}
            </span>
          )}
        </button>
      </li>
    );
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc closes it from anything in it.
    <div
      ref={panel}
      role="dialog"
      aria-labelledby={heading}
      className="comments-list"
      tabIndex={-1}
      data-editor-overlay
      data-testid="comments-list"
      onKeyDown={onKeyDown}
    >
      <div className="comment-head">
        <h2 id={heading}>{t("comments.title")}</h2>
        {only && (
          <button
            type="button"
            className="link-btn"
            onClick={() => commentsPanel.showList()}
            data-testid="comments-show-all"
          >
            {t("comments.showAll", { count: threads.length })}
          </button>
        )}
        <button
          type="button"
          className="icon-btn icon-btn-quiet"
          aria-label={t("common.close")}
          onClick={close}
          data-testid="comments-list-close"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="comment-scroll">
        {!listed.length && !unsent.length && (
          <p className="comment-empty" data-testid="comments-empty">
            {write ? t("comments.empty") : t("comments.none")}
          </p>
        )}
        <ul>
          {unsent.map(({ key, spot, text }) => (
            <li key={key}>
              <button type="button" className="comment-row" onClick={() => goTo(spot)} data-testid="comment-row-draft">
                <span className="comment-row-head">
                  <strong dir="auto">{titleOf(spot)}</strong>
                  <span className="comment-tag">{t("comments.draft")}</span>
                </span>
                <span className="comment-row-text" dir="auto">
                  {text}
                </span>
              </button>
            </li>
          ))}
          {open.map(row)}
        </ul>
        {done.length > 0 && (
          <details className="comments-done" open={!open.length || undefined}>
            <summary data-testid="comments-resolved">{t("comments.resolvedCount", { count: done.length })}</summary>
            <ul>{done.map(row)}</ul>
          </details>
        )}
      </div>
      {threads.length > 0 && !only && (
        <div className="comment-foot">
          <p className="comment-note" data-testid="comments-note">
            {t("comments.goesAlong")}
          </p>
          {save && (
            <button
              type="button"
              className="link-btn"
              onClick={() =>
                save.run?.({ target: "canvas", selection: desk.editor.getSelection(), editor: desk.editor })
              }
              data-testid="comments-save-without"
            >
              {t("file.saveWithoutComments")}
            </button>
          )}
          {write && (
            <button
              type="button"
              className="link-btn is-danger"
              onClick={() => {
                removeAll(desk);
                panel.current?.focus();
              }}
              data-testid="comments-remove-all"
            >
              {t("comments.removeAll")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
