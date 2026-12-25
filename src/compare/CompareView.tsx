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
import { t, useLocale } from "../i18n";
import { formatList } from "../i18n/format";
import { tRich } from "../i18n/rich";
import { createFileWriter, slugify } from "../interop/files";
import { copyText } from "../interop/ui/copyText";
import { toast } from "../interop/ui/toast";
import { isolate } from "../live/bidi";
import { compareVersions, countEntries, withoutMoves, type Entry } from "./compare";
import { CompareStage, type StageHandle } from "./CompareStage";
import { canvasId } from "./drawn";
import { asMarkdown, asText, changeWords, countWords, groupByKind, kindHeading, statusWord } from "./exportText";
import type { VersionPair } from "./request";
import { StatusBadge } from "./StatusBadge";

/** Settings shown of one thing before "Show more": enough for a normal edit, short enough to scan the list. */
const LINES = 4;

export interface CompareViewProps {
  pair: VersionPair;
  onSwap(): void;
  /** Back to choosing what to compare with (missing when it was opened for two given versions). */
  onAnother?: () => void;
  anotherLabel?: string;
  /** What can be done with the older version (the version history's Restore), and why it wasn't. */
  actions?: ReactNode;
  problem?: string;
  onClose(): void;
}

/** Two versions of a diagram, over the whole window: drawn together, and as a list. Nothing in it can edit. */
export function CompareView({ pair, onSwap, onAnother, anotherLabel, actions, problem, onClose }: CompareViewProps) {
  useLocale();
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stage = useRef<StageHandle | null>(null);
  const titleId = useId();
  useDialogInteraction(panel, backdrop, onClose, undefined, feedback);

  const [guess, setGuess] = useState(true);
  const [moves, setMoves] = useState(false);
  const [current, setCurrent] = useState<string>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const older = pair.older.diagram;
  const newer = pair.newer.diagram;
  const comparison = useMemo(() => compareVersions(older, newer, guess), [older, newer, guess]);
  // How many a guess would pair, kept while guessing is off so the switch can be turned on again.
  const guessed = useMemo(
    () => (guess ? comparison.guessed : compareVersions(older, newer).guessed),
    [guess, comparison, older, newer],
  );
  const total = useMemo(() => countEntries(comparison.entries), [comparison]);
  const entries = useMemo(() => (moves ? comparison.entries : withoutMoves(comparison.entries)), [comparison, moves]);
  // The list answers the switch at once; a big drawing and its marks follow, together.
  const drawing = useDeferredValue(useMemo(() => ({ comparison, entries }), [comparison, entries]));
  const drawable = [older, newer].some((d) => d.nodes.length || d.groups?.length || d.annotations?.length);
  const groups = useMemo(() => groupByKind(entries), [entries]);
  const index = entries.findIndex((e) => e.key === current);
  const selected = entries[index] as Entry | undefined;
  const names = { older: pair.older.name, newer: pair.newer.name };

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
    if (!entries.length) return;
    const next = index < 0 ? (by > 0 ? 0 : entries.length - 1) : (index + by + entries.length) % entries.length;
    show(entries[next].key, "step");
  };

  // The modal keeps its keys from the page (and from React's own handlers above it), so this listens on the panel.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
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
      writer.blob(image, `${slugify(newer.title)}-changes.png`);
      toast.dismiss(busy);
      toast.success(t("fileToast.exportedValue0", { value0: "PNG" }));
    } catch {
      toast.dismiss(busy);
      if (!cancel.signal.aborted) toast.error(t("compare.exportFailed"));
    } finally {
      writer.finish();
    }
  };

  const counts = countWords(moves ? total : { ...total, moved: 0 });
  return createPortal(
    <div ref={backdrop} className="cmp-backdrop" data-editor-overlay>
      <div
        ref={panel}
        className="cmp"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="compare-view"
      >
        <header className="cmp-head">
          <h2 id={titleId}>{t("file.compareTitle")}</h2>
          <div className="cmp-versions">
            <p data-testid="compare-older">
              <span>{t("compare.older")}</span> <b title={names.older}>{isolate(names.older)}</b>
            </p>
            <button
              type="button"
              className="icon-btn cmp-swap"
              onClick={onSwap}
              aria-label={t("compare.swap")}
              title={t("compare.swap")}
              data-testid="compare-swap"
            >
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2.5 5.5h10M9.5 2.5l3 3-3 3M13.5 10.5h-10M6.5 7.5l-3 3 3 3" />
              </svg>
            </button>
            <p data-testid="compare-newer">
              <span>{t("compare.newer")}</span> <b title={names.newer}>{isolate(names.newer)}</b>
            </p>
          </div>
          {onAnother && (
            <button type="button" className="btn cmp-another" onClick={onAnother} data-testid="compare-another">
              {anotherLabel ?? t("compare.another")}
            </button>
          )}
          {actions && <div className="cmp-actions">{actions}</div>}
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
          <section className="cmp-stage" aria-label={t("compare.canvas")}>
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
          <aside className="cmp-side" aria-label={t("compare.list")}>
            <div className="cmp-summary">
              {counts.length > 0 && (
                <p className="cmp-counts" data-testid="compare-counts">
                  {counts.map(({ status, text }) => (
                    <span key={status} data-testid={`compare-count-${status}`}>
                      <StatusBadge status={status} /> {text}
                    </span>
                  ))}
                </p>
              )}
              {!entries.length && (
                <div className="cmp-same" data-testid="compare-same">
                  <h3>{total.moved ? t("compare.onlyMoves") : t("compare.same")}</h3>
                  <p>{total.moved ? t("compare.onlyMovesDesc", { count: total.moved }) : t("compare.sameDesc")}</p>
                </div>
              )}
              {total.moved > 0 && (
                <label className="cmp-option" title={t("compare.showMovesHint")}>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={moves}
                    onChange={(e) => setMoves(e.target.checked)}
                    data-testid="compare-moves"
                  />
                  <span>{t("compare.showMoves", { count: total.moved })}</span>
                </label>
              )}
              {guessed > 0 && (
                <label className="cmp-option">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={guess}
                    onChange={(e) => setGuess(e.target.checked)}
                    aria-describedby={`${titleId}-guess`}
                    data-testid="compare-guess"
                  />
                  <span>
                    {t("compare.guess", { count: guessed })}
                    <small id={`${titleId}-guess`}>{t("compare.guessHint")}</small>
                  </span>
                </label>
              )}
            </div>
            <div className="cmp-list" ref={list} data-testid="compare-list">
              {groups.map((group) => (
                <section key={group.kind} aria-labelledby={`${titleId}-${group.kind}`}>
                  <h3 id={`${titleId}-${group.kind}`}>{kindHeading(group.kind)}</h3>
                  <ul>
                    {group.entries.map((e) => (
                      <Row
                        key={e.key}
                        entry={e}
                        current={e.key === current}
                        open={open.has(e.key)}
                        onSelect={showFromList}
                        onToggle={toggle}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            <div ref={feedback} className="cmp-feedback" data-feedback="inline" />
            {entries.length > 0 && (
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
                    onClick={() => void copy(asText(names, entries))}
                    data-testid="compare-copy-text"
                  >
                    {t("compare.copyText")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void copy(asMarkdown(names, entries))}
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

const Row = memo(function Row({
  entry: e,
  current,
  open,
  onSelect,
  onToggle,
}: {
  entry: Entry;
  current: boolean;
  open: boolean;
  onSelect(key: string): void;
  onToggle(key: string): void;
}) {
  // One more line takes no more room than the button that would hide it.
  const cut = !open && e.lines.length > LINES + 1;
  const lines = cut ? e.lines.slice(0, LINES) : e.lines;
  return (
    <li className={current ? "is-current" : undefined} data-status={e.status}>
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
