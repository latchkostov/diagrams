import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/Icon";
import { useDialogInteraction } from "../components/useDialogInteraction";
import { t } from "../i18n";
import { formatList } from "../i18n/format";
import { tRich } from "../i18n/rich";
import { createFileWriter, slugify } from "../interop/files";
import { copyText } from "../interop/ui/copyText";
import { toast } from "../interop/ui/toast";
import { countEntries, type Comparison, type Entry } from "./compare";
import { CompareStage, type StageHandle } from "./CompareStage";
import { canvasId } from "./drawn";
import { asMarkdown, asText, changeWords, countWords, statusWord, type EntryGroup } from "./exportText";
import { StatusBadge } from "./StatusBadge";

/** Settings shown of one thing before "Show more": enough for a normal edit, short enough to scan the list. */
const LINES = 4;

/** Entries that can be ticked. */
export interface Picks {
  picked: ReadonlySet<string>;
  /** Those that can't be ticked now. Their notes say why. */
  refused?: { has(key: string): boolean };
  /** What ticking an entry does, for a screen reader: "Take over: Orders". */
  label(entry: Entry): string;
  /** Stable, as `label` is, or one tick draws every row again. */
  onPick(keys: readonly string[], on: boolean): void;
}

/** A part of the list. `label`: what its own checkbox does, where entries can be ticked. */
export interface ListGroup extends EntryGroup {
  key: string;
  hint?: string;
  label?: string;
}

export interface CompareFrameProps {
  title: string;
  /** What is compared, and what can be done with it: the heading, up to the close button. */
  head: ReactNode;
  problem?: string;
  comparison: Comparison;
  /** What to list, in order. Every entry is in one group. */
  groups: readonly ListGroup[];
  names: { older: string; newer: string };
  /** Above the list. */
  summary: ReactNode;
  picks?: Picks;
  /** Listed, but marked on the canvas only when ticked or looked at. */
  quiet?(entry: Entry): boolean;
  /** Shown in place of the list. */
  panel?: ReactNode;
  canvasLabel: string;
  onClose(): void;
}

/** A difference over the whole window: drawn, and as a list to step through. Nothing in it can edit the diagram. */
export function CompareFrame({
  title,
  head,
  problem,
  comparison,
  groups,
  names,
  summary,
  picks,
  quiet,
  panel: instead,
  canvasLabel,
  onClose,
}: CompareFrameProps) {
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stage = useRef<StageHandle | null>(null);
  const titleId = useId();
  useDialogInteraction(panel, backdrop, onClose, undefined, feedback);

  const [current, setCurrent] = useState<string>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const entries = useMemo(() => groups.flatMap((g) => g.entries), [groups]);
  const { before, after } = comparison;
  const drawable = [before, after].some((d) => d.nodes.length || d.groups?.length || d.annotations?.length);
  const index = entries.findIndex((e) => e.key === current);
  const selected = entries[index] as Entry | undefined;
  const picked = picks?.picked;
  const louder = quiet
    ? entries.flatMap((e) => (quiet(e) && (e.key === current || picked?.has(e.key)) ? [e.key] : [])).join("\n")
    : "";
  const marks = useMemo(() => {
    const also = new Set(louder.split("\n"));
    // Something listed twice has the mark of its first entry.
    const seen = new Set<string>();
    return entries.filter((e) => {
      const id = canvasId(e);
      if (!id || seen.has(id) || (quiet?.(e) && !also.has(e.key))) return false;
      return seen.add(id);
    });
  }, [entries, quiet, louder]);
  // The list answers a switch at once; a big drawing and its marks follow, together.
  const drawing = useDeferredValue(useMemo(() => ({ comparison, entries: marks }), [comparison, marks]));

  const show = useCallback(
    (key: string, from: "list" | "canvas" | "step") => {
      setCurrent(key);
      const entry = entries.find((e) => e.key === key);
      const id = entry && canvasId(entry);
      if (id && from !== "canvas") stage.current?.goTo(id);
      const row = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
      row?.scrollIntoView({ block: "nearest" });
      if (from === "step" && list.current?.contains(document.activeElement)) row?.focus({ preventScroll: true });
    },
    [entries],
  );
  // Stable, so a step draws the two rows it's about and not a thousand.
  const showFromCanvas = useCallback((key: string) => show(key, "canvas"), [show]);
  const showFromList = useCallback((key: string) => show(key, "list"), [show]);
  const toggle = useCallback(
    (key: string) =>
      setOpen((was) => {
        const next = new Set(was);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  const step = (by: 1 | -1) => {
    if (!entries.length || instead) return;
    const next = index < 0 ? (by > 0 ? 0 : entries.length - 1) : (index + by + entries.length) % entries.length;
    show(entries[next].key, "step");
  };

  // The modal keeps its keys from the page (and from React's own handlers above it), so this listens on the panel.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // In an open menu a letter goes to the choice that starts with it.
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).matches("select")) return;
    const inList = !!list.current?.contains(e.target as Node);
    const key = e.key.toLowerCase();
    if (key === "n" || (inList && key === "arrowdown")) step(1);
    else if (key === "p" || (inList && key === "arrowup")) step(-1);
    else if (key === "f") stage.current?.fit();
    else if (key === "+" || key === "=") stage.current?.zoom(1);
    else if (key === "-") stage.current?.zoom(-1);
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const el = panel.current;
    const listener = (e: KeyboardEvent) => onKey(e);
    el?.addEventListener("keydown", listener);
    return () => el?.removeEventListener("keydown", listener);
  }, []);

  const copy = async (text: string) => {
    if (await copyText(text)) toast.success(t("compare.copied"));
    else toast.error(t("compare.copyFailed"));
  };
  const exportPng = async () => {
    const viewport = stage.current?.viewport();
    if (!viewport) return;
    const cancel = new AbortController();
    const writer = createFileWriter();
    const busy = toast.busy(t("fileToast.exportingImage", { format: "PNG" }), {
      blocking: true,
      action: { label: t("common.cancel"), run: () => cancel.abort(), testId: "compare-export-cancel", focus: true },
    });
    try {
      const { renderDiagramImage } = await import("../interop/image");
      const image = await renderDiagramImage("png", {
        viewport,
        header: {
          title: t("compare.summaryTitle", names),
          description: formatList(countWords(countEntries(entries)).map((c) => c.text)) || undefined,
        },
        signal: cancel.signal,
        onEscape: () => cancel.abort(),
        onProgress: (done) => toast.progress(busy, done),
      });
      cancel.signal.throwIfAborted();
      writer.blob(image, `${slugify(after.title)}-changes.png`);
      toast.dismiss(busy);
      toast.success(t("fileToast.exportedValue0", { value0: "PNG" }));
    } catch {
      toast.dismiss(busy);
      if (!cancel.signal.aborted) toast.error(t("compare.exportFailed"));
    } finally {
      writer.finish();
    }
  };

  return createPortal(
    <div ref={backdrop} className="cmp-backdrop" data-editor-overlay>
      <div
        ref={panel}
        className={picks ? "cmp has-picks" : "cmp"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="compare-view"
      >
        <header className="cmp-head">
          <h2 id={titleId}>{title}</h2>
          {head}
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t("common.close")}
            title={t("common.close")}
            data-testid="compare-close"
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        {problem && (
          <p className="cmp-error" role="alert" data-testid="compare-problem">
            {problem}
          </p>
        )}
        <div className="cmp-body">
          <section className="cmp-stage" aria-label={canvasLabel}>
            <CompareStage
              drawing={drawing}
              selected={selected && canvasId(selected)}
              onSelect={showFromCanvas}
              stageRef={stage}
            />
            <div className="cmp-zoom">
              <button
                type="button"
                className="icon-btn"
                onClick={() => stage.current?.zoom(-1)}
                aria-label={t("compare.zoomOut")}
                title={t("compare.zoomOut")}
                data-testid="compare-zoom-out"
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 8h10" />
                </svg>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => stage.current?.zoom(1)}
                aria-label={t("compare.zoomIn")}
                title={t("compare.zoomIn")}
                data-testid="compare-zoom-in"
              >
                <Icon name="plus" size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => stage.current?.fit()}
                aria-label={t("compare.fit")}
                title={t("compare.fit")}
                data-testid="compare-fit"
              >
                <Icon name="fit" size={14} />
              </button>
            </div>
          </section>
          <aside className="cmp-side" aria-label={t("compare.list")} data-testid="compare-side">
            <div className="cmp-summary">{summary}</div>
            {instead ?? (
              <div className="cmp-list" ref={list} data-testid="compare-list">
                {groups.map((group) => (
                  <section
                    key={group.key}
                    aria-labelledby={`${titleId}-${group.key}`}
                    data-testid={`compare-group-${group.key}`}
                  >
                    <GroupHead group={group} id={`${titleId}-${group.key}`} picks={picks} />
                    <ul>
                      {group.entries.map((e) => (
                        <Row
                          key={e.key}
                          entry={e}
                          current={e.key === current}
                          open={open.has(e.key)}
                          picked={picks?.picked.has(e.key)}
                          refused={picks?.refused?.has(e.key)}
                          label={picks?.label}
                          onPick={picks?.onPick}
                          onSelect={showFromList}
                          onToggle={toggle}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            <div ref={feedback} className="cmp-feedback" data-feedback="inline" />
            {!instead && entries.length > 0 && (
              <footer className="cmp-foot">
                <div className="cmp-step">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => step(-1)}
                    title={t("compare.previous")}
                    aria-label={t("compare.previous")}
                    aria-keyshortcuts="P"
                    data-testid="compare-previous"
                  >
                    <span className="cmp-up">
                      <Icon name="chevron-down" size={13} />
                    </span>{" "}
                    <kbd aria-hidden>P</kbd>
                  </button>
                  <span className="cmp-place" data-testid="compare-place">
                    {selected
                      ? t("compare.ofTotal", { index: index + 1, total: entries.length })
                      : t("compare.total", { count: entries.length })}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => step(1)}
                    title={t("compare.next")}
                    aria-label={t("compare.next")}
                    aria-keyshortcuts="N"
                    data-testid="compare-next"
                  >
                    <Icon name="chevron-down" size={13} /> <kbd aria-hidden>N</kbd>
                  </button>
                </div>
                <div className="cmp-out">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void copy(asText(names, entries, groups))}
                    data-testid="compare-copy-text"
                  >
                    {t("compare.copyText")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void copy(asMarkdown(names, entries, groups))}
                    data-testid="compare-copy-markdown"
                  >
                    {t("compare.copyMarkdown")}
                  </button>
                  {drawable && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void exportPng()}
                      data-testid="compare-export-png"
                    >
                      {t("file.exportPng")}
                    </button>
                  )}
                </div>
              </footer>
            )}
            <p className="sr-only" role="status" data-testid="compare-status">
              {selected &&
                t("compare.stepped", {
                  index: index + 1,
                  total: entries.length,
                  name: selected.name,
                  status: statusWord(selected.status),
                })}
            </p>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function GroupHead({ group, id, picks }: { group: ListGroup; id: string; picks?: Picks }) {
  const ticked = picks ? group.entries.filter((e) => picks.picked.has(e.key)).length : 0;
  const all = ticked === group.entries.length;
  const more = !!picks && group.entries.some((e) => !picks.picked.has(e.key) && !picks.refused?.has(e.key));
  const heading = (
    <>
      <h3 id={id}>{group.heading}</h3>
      {group.hint && <p className="cmp-hint">{group.hint}</p>}
    </>
  );
  if (!picks) return heading;
  return (
    <div className="cmp-group">
      <label className="cmp-pick">
        <input
          type="checkbox"
          checked={all}
          disabled={!ticked && !more}
          ref={(el) => {
            if (el) el.indeterminate = ticked > 0 && !all;
          }}
          onChange={() =>
            picks.onPick(
              group.entries.map((e) => e.key),
              more,
            )
          }
          aria-label={group.label}
          data-testid={`compare-pick-group-${group.key}`}
        />
      </label>
      <div>{heading}</div>
    </div>
  );
}

const Row = memo(function Row({
  entry: e,
  current,
  open,
  picked,
  refused,
  label,
  onPick,
  onSelect,
  onToggle,
}: {
  entry: Entry;
  current: boolean;
  open: boolean;
  /** Undefined where nothing can be ticked. */
  picked?: boolean;
  refused?: boolean;
  label?: Picks["label"];
  onPick?: Picks["onPick"];
  onSelect(key: string): void;
  onToggle(key: string): void;
}) {
  // One more line takes no more room than the button that would hide it.
  const cut = !open && e.lines.length > LINES + 1;
  const lines = cut ? e.lines.slice(0, LINES) : e.lines;
  return (
    <li
      className={[current && "is-current", onPick && "has-pick"].filter(Boolean).join(" ") || undefined}
      data-status={e.status}
    >
      {onPick && (
        <label className="cmp-pick">
          <input
            type="checkbox"
            checked={!!picked}
            disabled={refused}
            onChange={(event) => onPick([e.key], event.target.checked)}
            aria-label={label?.(e)}
            data-testid={`compare-pick-${e.key}`}
          />
        </label>
      )}
      <button
        type="button"
        className="cmp-row"
        onClick={() => onSelect(e.key)}
        aria-current={current || undefined}
        data-key={e.key}
        data-testid={`compare-row-${e.key}`}
      >
        <StatusBadge status={e.status} />
        <span className="cmp-what">
          <span className="sr-only">{statusWord(e.status)}</span> <span className="cmp-name">{e.name}</span>{" "}
          {e.type && <span className="cmp-type">{e.type}</span>}{" "}
          {e.guessed && <span className="cmp-guessed">{t("compare.guessed")}</span>}
          {lines.map((line, i) => (
            // The lines of one entry never reorder: their place is their identity.
            <span key={i} className="cmp-line-text">
              {tRich("compare.lineShown", {
                setting: line.setting,
                change: changeWords(line, e.status),
                b: (chunks) => <b>{chunks}</b>,
              })}
            </span>
          ))}
          {e.notes?.map((note) => (
            <span key={note} className="cmp-note">
              {note}
            </span>
          ))}
        </span>
      </button>
      {(cut || open) && (
        <button
          type="button"
          className="btn btn-ghost cmp-more"
          onClick={() => onToggle(e.key)}
          aria-expanded={open}
          data-testid={`compare-more-${e.key}`}
        >
          {cut ? t("compare.more", { count: e.lines.length - LINES }) : t("compare.less")}
        </button>
      )}
    </li>
  );
});
