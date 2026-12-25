import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useStore, useStoreApi, type ReactFlowState } from "@xyflow/react";
import { useCameraController } from "../canvas/camera";
import { commentsPanel, useCommentsPanel, type CommentSpot } from "../canvas/comments/panel";
import type { EdgeRoute } from "../canvas/geometry/router";
import { useInteraction } from "../canvas/interaction/context";
import { Icon } from "../components/Icon";
import { formatCombo } from "../editor/shortcuts";
import type { EditorApi } from "../editor/types";
import { getLocale, t } from "../i18n";
import { formatAgo } from "../i18n/relativeTime";
import { usePhone } from "../lib/usePhone";
import { cleanName, COMMENT_LIMITS } from "../model/comments";
import type { CommentMessage, CommentThread } from "../model/types";
import { addReply, addThread, changeText, removeMessage, reopen, resolve } from "./commands";
import { pieces } from "./links";
import { commentName, draftKey, draftStore, mine, useLocalComments } from "./local";
import { besidePlace, coveredBy, markPlace, type MarkItem } from "./marks";
import type { ThreadPlace } from "./threads";

export interface PopoverProps {
  spot: CommentSpot;
  /** What it's called, for its heading. */
  title: string;

  /** What to stand beside; undefined when that's gone. */
  on: MarkItem["on"] | undefined;
  /** The threads it shows, and how many resolved ones this thing also has. */
  threads: readonly CommentThread[];
  resolved: readonly string[];
  /** Where a new thread goes; undefined when there's no place for one. */
  place: ThreadPlace | undefined;
  editor: EditorApi;
  documentId: string;
  alias: string | undefined;
  routes: ReadonlyMap<string, EdgeRoute>;
}

const touch = () => window.matchMedia("(pointer: coarse)").matches;

/** Comment text: plain, its web addresses linked, each person's own writing direction kept. */
export function CommentText({ text }: { text: string }) {
  return (
    <p className="comment-text" dir="auto" data-testid="comment-text">
      {pieces(text).map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" dir="ltr" data-testid="comment-link">
            {p.href}
          </a>
        ),
      )}
    </p>
  );
}

const Ago = ({ at }: { at: string }) => (
  <time dateTime={at} title={new Date(at).toLocaleString(getLocale(), { dateStyle: "long", timeStyle: "short" })}>
    {formatAgo(Date.parse(at))}
  </time>
);

/** Who writes: the room's name, else the one kept on this device. */
const useAuthor = (alias: string | undefined) => {
  useLocalComments();
  return cleanName(alias, COMMENT_LIMITS.name) || commentName.get();
};

/** A box to write in. What's typed is kept as a draft at every key, so closing loses nothing. */
function Composer({
  documentId,
  draft,
  spot,
  alias,
  label,
  action,
  start,
  onSend,
  onCancel,
  children,
}: {
  documentId: string;
  /** The draft's key. */
  draft: string;
  /** A new thread's place: its marker waits there. */
  spot?: CommentSpot;
  alias: string | undefined;
  label: string;
  action: string;
  /** Text to begin with, when there's no draft (editing). */
  start?: string;
  /** Whether it was saved: only then does the draft go. */
  onSend(text: string, by: string): boolean;
  onCancel?(): void;
  children?: ReactNode;
}) {
  const by = useAuthor(alias);
  const kept = draftStore.get(documentId, draft);
  const text = kept ?? start ?? "";
  const [naming, setNaming] = useState(!by);
  const [name, setName] = useState(by);
  const [missing, setMissing] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const left = COMMENT_LIMITS.text - text.length;
  const editing = start !== undefined;
  const asks = !editing && !alias && naming;
  const send = () => {
    if (!text.trim()) return;
    const author = asks ? cleanName(name, COMMENT_LIMITS.name) : by;
    if (!author && !editing) {
      setMissing(true);
      nameField.current?.focus();
      return;
    }
    if (asks) commentName.set(author);
    if (!onSend(text, author)) return;
    setNaming(false);
    draftStore.drop(documentId, draft);
    area.current?.focus();
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Ctrl+Enter sends from anything in it.
    <form
      className="comment-composer"
      data-testid="comment-composer"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          send();
        }
      }}
    >
      <textarea
        ref={area}
        rows={2}
        value={text}
        dir="auto"
        maxLength={COMMENT_LIMITS.text}
        aria-label={label}
        placeholder={label}
        aria-describedby={left <= 200 ? `${id}-left` : undefined}
        onChange={(e) => draftStore.set(documentId, draft, e.target.value, spot, editing)}
        data-testid="comment-input"
      />
      {left <= 200 && (
        <span className="comment-note" id={`${id}-left`} data-testid="comment-left">
          {t("comments.left", { count: left })}
        </span>
      )}
      {asks && (
        <label className="comment-name">
          <span>{t("comments.yourName")}</span>
          <input
            ref={nameField}
            value={name}
            dir="auto"
            maxLength={COMMENT_LIMITS.name}
            autoComplete="nickname"
            aria-invalid={missing || undefined}
            aria-describedby={`${id}-name`}
            onChange={(e) => {
              setName(e.target.value);
              setMissing(false);
            }}
            data-testid="comment-name"
          />
          <span
            className={missing ? "comment-note is-error" : "comment-note"}
            id={`${id}-name`}
            role={missing ? "alert" : undefined}
            data-testid="comment-name-note"
          >
            {missing ? t("comments.nameMissing") : t("comments.nameNote")}
          </span>
        </label>
      )}
      <div className="comment-actions">
        {children}
        <span className="comment-grow" />
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} data-testid="comment-cancel">
            {t("common.cancel")}
          </button>
        )}
        <button
          className="btn btn-primary"
          disabled={!text.trim()}
          title={formatCombo("Mod+Enter")}
          data-testid="comment-send"
        >
          {action}
        </button>
      </div>
      {!editing && !asks && (
        <p className="comment-note" data-testid="comment-as">
          {t("comments.as", { name: by })}{" "}
          {!alias && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setName(by);
                setNaming(true);
              }}
              data-testid="comment-rename"
            >
              {t("comments.changeName")}
            </button>
          )}
        </p>
      )}
    </form>
  );
}

function Message({
  message: m,
  own,
  editor,
  documentId,
  onGone,
}: {
  message: CommentMessage;
  own: boolean;
  editor: EditorApi;
  documentId: string;
  /** Its focused control went: the conversation takes the focus. */
  onGone(): void;
}) {
  const draft = `edit:${m.id}`;
  const [editing, setEditing] = useState(false);
  if (m.deleted)
    return (
      <li className="comment-message is-deleted" data-testid="comment-message-deleted">
        {t("comments.wasDeleted")}
      </li>
    );
  const name = m.by || t("comments.noName");
  const open = own && (editing || draftStore.get(documentId, draft) !== undefined);
  const done = () => {
    setEditing(false);
    draftStore.drop(documentId, draft);
    onGone();
  };
  return (
    <li className="comment-message" data-testid="comment-message" data-message={m.id}>
      <div className="comment-meta">
        <strong dir="auto" data-testid="comment-author">
          {name}
        </strong>
        <Ago at={m.time} />
        {m.edited && <span data-testid="comment-edited">{t("comments.edited")}</span>}
        {own && !open && (
          <span className="comment-own">
            <button
              type="button"
              className="link-btn"
              aria-label={t("comments.editNamed", { text: m.text!.slice(0, 40) })}
              onClick={() => setEditing(true)}
              data-testid="comment-edit"
            >
              {t("comments.edit")}
            </button>
            <button
              type="button"
              className="link-btn"
              aria-label={t("comments.deleteNamed", { text: m.text!.slice(0, 40) })}
              onClick={() => {
                removeMessage(editor, m.id);
                onGone();
              }}
              data-testid="comment-delete"
            >
              {t("comments.delete")}
            </button>
          </span>
        )}
      </div>
      {open ? (
        <Focused>
          <Composer
            documentId={documentId}
            draft={draft}
            alias={undefined}
            label={t("comments.editLabel")}
            action={t("comments.save")}
            start={m.text}
            onCancel={done}
            onSend={(text) => {
              if (text.trim() !== m.text) changeText(editor, m.id, text);
              done();
              return true;
            }}
          />
        </Focused>
      ) : (
        <CommentText text={m.text!} />
      )}
    </li>
  );
}

/** A thread's own row: resolve it, or answer. With several threads here, the box to write in opens on Reply. */
function Answer({
  thread: th,
  alone,
  alias,
  editor,
  documentId,
  onResolve,
}: {
  thread: CommentThread;
  alone: boolean;
  alias: string | undefined;
  editor: EditorApi;
  documentId: string;
  onResolve(): void;
}) {
  const draft = draftKey({ thread: th.id });
  const [replying, setReplying] = useState(false);
  const resolved = th.status?.resolved;
  const button = (
    <button type="button" className="btn btn-ghost" onClick={onResolve} data-testid="comment-resolve">
      <Icon name={resolved ? "undo" : "check"} size={14} />
      {resolved ? t("comments.reopen") : t("comments.resolve")}
    </button>
  );
  if (!alone && !replying && draftStore.get(documentId, draft) === undefined)
    return (
      <div className="comment-actions is-row">
        {button}
        <span className="comment-grow" />
        <button type="button" className="btn" onClick={() => setReplying(true)} data-testid="comment-reply">
          {t("comments.reply")}
        </button>
      </div>
    );
  const composer = (
    <Composer
      documentId={documentId}
      draft={draft}
      alias={alias}
      label={t("comments.replyLabel")}
      action={t("comments.reply")}
      onSend={(text, by) => addReply(editor, th.id, text, by)}
    >
      {button}
    </Composer>
  );
  return replying ? <Focused>{composer}</Focused> : composer;
}

/** Its first text field takes the keyboard as it appears. */
function Focused({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector("textarea")?.focus({ preventScroll: true }), []);
  return <div ref={ref}>{children}</div>;
}

export function ThreadPopover(props: PopoverProps) {
  const { spot, title, on, threads, resolved, place, editor, documentId, alias, routes } = props;
  const phone = usePhone();
  const panel = useRef<HTMLDivElement>(null);
  const interaction = useInteraction();
  const camera = useCameraController();
  const store = useStoreApi();
  const author = useAuthor(alias);
  const heading = useId();
  const key = draftKey(spot);
  // A thread of its own beside the ones already here.
  const [another, setAnother] = useState(() => threads.length > 0 && draftStore.get(documentId, key) !== undefined);
  const own = useMemo(() => mine.ids(), [threads]); // eslint-disable-line react-hooks/exhaustive-deps -- Read again with each new message.
  const fresh = !threads.length;

  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    commentsPanel.closeThread();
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
    // To read on a phone, the keyboard stays down.
    const field = fresh || !touch() ? panel.current?.querySelector("textarea") : null;
    (field ?? panel.current)?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !e.target.closest(
          '[data-testid="comment-thread"], [data-testid="comments-list"], [data-testid^="comment-marker-"], [data-testid="toast"]',
        )
      )
        commentsPanel.closeThread();
    };
    document.addEventListener("pointerdown", outside, true);
    const detach = interaction?.attachEscape(() => {
      closeRef.current();
      return true;
    });
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      detach?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Once, as it opens.
  }, []);

  // Beside the thing, following it as the canvas moves.
  const [size, setSize] = useState({ width: 320, height: 200 });
  useLayoutEffect(() => {
    const el = panel.current!;
    const read = () => setSize({ width: el.offsetWidth, height: el.offsetHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const listOpen = !!useCommentsPanel().list;
  const at = useStore(
    (s: ReactFlowState) => {
      const covered = coveredBy(listOpen, document.documentElement.dir === "rtl", s.width);
      const box = on === undefined ? undefined : anchorBox(s, routes, on);
      return besidePlace(box, size, { width: s.width, height: s.height }, covered);
    },
    (a, b) => a.x === b.x && a.y === b.y,
  );
  const target = useStore((s: ReactFlowState) => (on === undefined ? undefined : markPlace(s, routes, on)), samePlace);
  // On a phone it covers the top of the canvas: what it's about moves clear of it.
  useEffect(() => {
    if (!phone || !target) return;
    const zoom = Math.max(store.getState().transform[2], 0.9);
    camera?.goTo({ x: target.x, y: target.y - panel.current!.offsetHeight / 2 / zoom });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only as it opens; afterwards the canvas is the person's.
  }, []);

  const toPanel = () => panel.current?.focus({ preventScroll: true });
  // The box that was written in went (the comment is a thread now): the keyboard stays here.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) toPanel();
  }, [threads.length, another]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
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
      className={phone ? "comment-thread is-sheet" : "comment-thread"}
      style={phone ? undefined : { left: at.x, top: at.y }}
      tabIndex={-1}
      data-editor-overlay
      data-testid="comment-thread"
      onKeyDown={onKeyDown}
    >
      <div className="comment-head">
        <h2 id={heading} dir="auto" data-testid="comment-title">
          {title}
        </h2>
        <button
          type="button"
          className="icon-btn icon-btn-quiet"
          aria-label={t("common.close")}
          onClick={close}
          data-testid="comment-close"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="comment-scroll">
        {threads.map((th) => (
          <section key={th.id} className="comment-section" data-testid="comment-section" data-thread={th.id}>
            {th.status?.resolved && (
              <p className="comment-note" data-testid="comment-resolved-by">
                {th.status.by ? t("comments.resolvedBy", { name: th.status.by }) : t("comments.resolvedTag")}{" "}
                <Ago at={th.status.time} />
              </p>
            )}
            <div role="log" aria-label={t("comments.messages")}>
              <ol>
                {th.messages.map((m) => (
                  <Message
                    key={m.id}
                    message={m}
                    own={own.has(m.id)}
                    editor={editor}
                    documentId={documentId}
                    onGone={toPanel}
                  />
                ))}
              </ol>
            </div>
            <Answer
              thread={th}
              alone={threads.length === 1}
              alias={alias}
              editor={editor}
              documentId={documentId}
              onResolve={() => {
                if (th.status?.resolved) return reopen(editor, th.id, author);
                resolve(editor, th.id, author);
                if (threads.length === 1) close();
                else toPanel();
              }}
            />
          </section>
        ))}
        {place && (fresh || another) && (
          <Composer
            key="new"
            documentId={documentId}
            draft={key}
            spot={spot}
            alias={alias}
            label={t("comments.newLabel")}
            action={t("comments.send")}
            onSend={(text, by) => {
              const id = addThread(editor, place, text, by);
              if (!id) return false;
              setAnother(false);
              // A place has no other name than its thread.
              if (!("target" in spot)) commentsPanel.show({ thread: id });
              return true;
            }}
          />
        )}
        {("target" in spot ? !fresh && !another : false) || resolved.length > 0 ? (
          <div className="comment-more">
            {"target" in spot && !fresh && !another && (
              <button type="button" className="link-btn" onClick={() => setAnother(true)} data-testid="comment-another">
                {t("comments.another")}
              </button>
            )}
            {resolved.length > 0 && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  commentsPanel.closeThread();
                  commentsPanel.showList(resolved);
                }}
                data-testid="comment-show-resolved"
              >
                {t("comments.showResolved", { count: resolved.length })}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const samePlace = (a?: { x: number; y: number }, b?: { x: number; y: number }) => a?.x === b?.x && a?.y === b?.y;

/** What the conversation stands beside, in the pane's pixels. */
function anchorBox(s: ReactFlowState, routes: ReadonlyMap<string, EdgeRoute>, on: MarkItem["on"]) {
  const [tx, ty, zoom] = s.transform;
  const n = typeof on === "string" ? s.nodeLookup.get(on) : undefined;
  if (n) {
    const { x, y } = n.internals.positionAbsolute;
    const width = (n.measured?.width ?? n.width ?? 0) * zoom;
    return { x: tx + x * zoom, y: ty + y * zoom, width, height: (n.measured?.height ?? n.height ?? 0) * zoom };
  }
  const at = markPlace(s, routes, on);
  return at && { x: tx + at.x * zoom - 13, y: ty + at.y * zoom - 13, width: 26, height: 26 };
}
