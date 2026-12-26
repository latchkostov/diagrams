import { useCallback, useId, useMemo, useState } from "react";
import type { Entry } from "../compare/compare";
import { CompareFrame, type ListGroup } from "../compare/CompareFrame";
import { t, useLocale } from "../i18n";
import { formatList } from "../i18n/format";
import { tRich } from "../i18n/rich";
import type { ImportGraph, TraceCoverage } from "../interop/infra/graph";
import { ENOUGH } from "../interop/traces/measure";
import { formatImportMessage } from "../interop/ui/importMessages";
import { notify } from "../interop/ui/toast";
import { isolate } from "../live/bidi";
import { diagramDiff } from "../model/diagramDiff";
import type { DiagramFile, DiagramNode } from "../model/types";
import { paletteHost } from "../palette/host";
import { getStencil } from "../stencils/registry";
import { matchParts, roleOf, type Choice, type Match, type Matching, type Part } from "./match";
import { goesWith, kindOfRole } from "./names";
import { applyComparison, GROUPS, pickedOf, planUpdate, touch, type Group, type Row, type Touched } from "./plan";
import type { Reason } from "./removal";

export interface UpdateViewProps {
  /** The diagram the selection was based on. Reject stale selections before applying them. */
  now: DiagramFile;
  graph: ImportGraph;
  file: string;
  /** Nothing matched: it starts with the list of matches. */
  byHand?: boolean;
  onNew(): void;
  onClose(): void;
}

let sequence = 0;
const quiet = (e: Entry) => e.key.startsWith("close:");
const label = (e: Entry) =>
  e.status === "unseen" ? t("tracesUpdate.remove", { name: e.name }) : t("tracesUpdate.take", { name: e.name });

/** What newer traces say about the open diagram, as a comparison whose entries can be ticked and taken over. */
export function UpdateView({ now, graph, file, byHand = false, onNew, onClose }: UpdateViewProps) {
  const locale = useLocale();
  const id = useId();
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [touched, setTouched] = useState<Touched>(new Map());
  const [list, setList] = useState<"changes" | "matches">(byHand ? "matches" : "changes");
  const [problem, setProblem] = useState<string>();
  const [documentId] = useState(() => paletteHost.get().canvas?.documentId);

  const matching = useMemo(() => matchParts(now, graph, choices), [now, graph, choices]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the rows are in the language on screen
  const plan = useMemo(() => planUpdate(now, graph, matching), [now, graph, matching, locale]);
  const { rows, removals, comparison, tooMany } = plan;
  const picked = useMemo(() => pickedOf(plan, touched), [plan, touched]);
  const refused = useMemo(() => removals.refused(picked), [removals, picked]);
  const onPick = useCallback(
    (keys: readonly string[], on: boolean) => {
      setTouched((was) => touch(plan, was, keys, on));
      setProblem(undefined);
    },
    [plan],
  );
  const picks = useMemo(() => ({ picked, refused, label, onPick }), [picked, refused, onPick]);
  const groups = useMemo(
    () =>
      GROUPS.flatMap((group): ListGroup[] => {
        const entries = rows
          .filter((r) => r.group === group)
          .map((r) => ({ ...r.entry, notes: notesOf(r, refused.get(r.key)) }));
        const heading = headings[group]();
        return entries.length
          ? [
              {
                key: group,
                heading,
                hint: hints[group]?.(),
                label:
                  group === "unseen"
                    ? t("tracesUpdate.removeAll", { group: heading })
                    : t("tracesUpdate.takeAll", { group: heading }),
                entries,
              },
            ]
          : [];
      }),
    [rows, refused],
  );

  const choose = (key: string, choice: Choice) => {
    setChoices((was) => {
      const next = new Map(was);
      // One component is one name's: the last one it was given to.
      if (typeof choice === "object")
        for (const [other, c] of was) if (typeof c === "object" && c.node === choice.node) next.delete(other);
      return next.set(key, choice);
    });
    setProblem(undefined);
  };
  const apply = () => {
    const canvas = paletteHost.get().canvas;
    if (!canvas || canvas.documentId !== documentId) return setProblem(t("tracesUpdate.otherDiagram"));
    const chosen = rows.filter((r) => picked.has(r.key));
    try {
      const before = canvas.editor.getDiagram();
      const next = applyComparison(now, before, graph, chosen);
      if (!next) return setProblem(t("tracesUpdate.stale"));
      const diff = canvas.editor.applyDiagram(next, { merge: `traces:${++sequence}` });
      if (diff.hasChanges && !diagramDiff(before, canvas.editor.getDiagram()).hasChanges)
        return setProblem(t("tracesUpdate.refused"));
    } catch {
      return setProblem(t("tracesUpdate.failed"));
    }
    onClose();
    // Once the dialog has closed, so that Undo is on the page, where the change is.
    requestAnimationFrame(() =>
      notify(t("tracesUpdate.done", { count: chosen.length, file: isolate(file) }), {
        kind: "success",
        action: {
          get label() {
            return t("tracesUpdate.undo");
          },
          run: () => paletteHost.get().canvas?.editor.undo(),
          undoes: true,
          testId: "traces-update-undo",
        },
      }),
    );
  };

  const nodes = useMemo(() => new Map(now.nodes.map((n) => [n.id, n])), [now]);
  const unsure = [...matching.of.values()].filter((m) => m.is === "unsure").length;
  const hint = matching.hints[0] as Matching["hints"][number] | undefined;
  const real = rows.some((r) => r.group !== "close");
  const names = { older: now.title, newer: file };
  const { coverage } = graph;

  return (
    <CompareFrame
      title={t("tracesUpdate.title")}
      problem={problem}
      comparison={comparison}
      groups={groups}
      names={names}
      canvasLabel={t("tracesUpdate.canvas")}
      picks={picks}
      quiet={quiet}
      onClose={onClose}
      head={
        <>
          <div className="cmp-versions">
            <p data-testid="compare-older">
              <span>{t("tracesUpdate.diagram")}</span> <b title={names.older}>{isolate(names.older)}</b>
            </p>
            <p data-testid="compare-newer">
              <span>{t("tracesUpdate.traces")}</span> <b title={names.newer}>{isolate(names.newer)}</b>
            </p>
          </div>
          <div className="cmp-actions">
            <button type="button" className="btn" onClick={onNew} data-testid="traces-update-new">
              {t("tracesUpdate.new")}
            </button>
            {rows.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={apply}
                disabled={!picked.size}
                data-testid="traces-update-apply"
              >
                {t("tracesUpdate.apply", { count: picked.size })}
              </button>
            )}
          </div>
        </>
      }
      summary={
        <>
          {coverage && (
            <p className="tu-covers" data-testid="traces-update-covers">
              {t("tracesUpdate.covers", {
                period: periodOf(coverage, locale),
                requests: coverage.requests,
                traces: coverage.traces,
              })}
              <br />
              {coverage.requests < ENOUGH ? t("tracesUpdate.fewRequests") : formatImportMessage(coverage.note)}
            </p>
          )}
          {tooMany > 0 && (
            <p className="tu-covers" data-testid="traces-update-too-many">
              {t("tracesUpdate.tooMany", { count: tooMany })}
            </p>
          )}
          {unsure > 0 && list === "changes" && (
            <p className="tu-covers" data-testid="traces-update-unsure">
              {t("tracesUpdate.unsure", { count: unsure })}
            </p>
          )}
          {hint && (
            <div className="tu-ask" data-testid="traces-update-hint">
              <p id={`${id}-hint`}>
                {tRich("tracesUpdate.hint", {
                  name: isolate(matching.parts.find((p) => p.key === hint.key)!.label),
                  component: isolate(nameOf(nodes.get(hint.node)!)),
                  b: (chunks) => <b>{chunks}</b>,
                })}
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => choose(hint.key, { node: hint.node })}
                aria-describedby={`${id}-hint`}
                data-testid="traces-update-same"
              >
                {t("tracesUpdate.same")}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => choose(hint.key, "new")}
                aria-describedby={`${id}-hint`}
                data-testid="traces-update-not-same"
              >
                {t("tracesUpdate.notSame")}
              </button>
            </div>
          )}
          <div className="segmented tu-lists" role="group" aria-label={t("tracesUpdate.lists")}>
            {(["changes", "matches"] as const).map((which) => (
              <button
                key={which}
                type="button"
                className={list === which ? "is-on" : undefined}
                aria-pressed={list === which}
                onClick={() => setList(which)}
                data-testid={`traces-update-${which}`}
              >
                {which === "changes" ? t("tracesUpdate.changes") : t("tracesUpdate.matches")}
              </button>
            ))}
          </div>
          {!real && list === "changes" && (
            <div className="cmp-same" data-testid="compare-same">
              <h3>{rows.length ? t("tracesUpdate.noReal") : t("tracesUpdate.none")}</h3>
              <p>{rows.length ? t("tracesUpdate.noRealDesc") : t("tracesUpdate.noneDesc")}</p>
            </div>
          )}
        </>
      }
      panel={list === "matches" ? <Matches now={now} matching={matching} nodes={nodes} onChoose={choose} /> : undefined}
    />
  );
}

const headings: Record<Group, () => string> = {
  new: () => t("tracesUpdate.groupNew"),
  measured: () => t("tracesUpdate.groupMeasured"),
  hand: () => t("tracesUpdate.groupHand"),
  unseen: () => t("tracesUpdate.groupUnseen"),
  close: () => t("tracesUpdate.groupClose"),
};
const hints: Partial<Record<Group, () => string>> = {
  hand: () => t("tracesUpdate.groupHandHint"),
  unseen: () => t("tracesUpdate.groupUnseenHint"),
  close: () => t("tracesUpdate.groupCloseHint"),
};

const listed = (names: readonly string[]) =>
  formatList([...names.slice(0, 3), ...(names.length > 3 ? ["…"] : [])].map((name) => isolate(name)));

const whyNot: Record<Reason["because"], (names: string) => string> = {
  scaling: (names) => t("tracesUpdate.keptForScaling", { names }),
  lookup: (names) => t("tracesUpdate.keptForLookup", { names }),
  simulation: (names) => t("tracesUpdate.keptForSimulation", { names }),
  other: () => t("tracesUpdate.kept"),
};

/** What a row's numbers rest on, and what taking something away does or why it can't go. */
function notesOf(r: Row, reason: Reason | undefined): string[] {
  const { change, calls, before, simulations, routed } = r;
  if (change.do === "name") return [t("tracesUpdate.calls", { name: isolate(change.as) })];
  if (change.do === "follow") return [t("tracesUpdate.follows")];
  if (change.do === "scale") return [t("tracesUpdate.scales")];
  return [
    ...(reason ? [whyNot[reason.because](listed(reason.names))] : []),
    ...(routed
      ? [
          t("tracesUpdate.routed", { routers: listed(routed.routers), rules: routed.rules }),
          ...(routed.emptied ? [t("route.defaultEmptied")] : []),
        ]
      : []),
    ...(simulations ? [t("tracesUpdate.usedBy", { count: simulations })] : []),
    ...(calls
      ? [before ? t("tracesUpdate.basisBoth", { count: calls, before }) : t("tracesUpdate.basis", { count: calls })]
      : []),
    ...(r.partial ? [t("tracesUpdate.partial")] : []),
  ];
}

function periodOf({ from, to }: TraceCoverage, locale: string): string {
  const thisYear = new Date(from).getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(thisYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).formatRange(from, to);
}

const nameOf = (n: DiagramNode) => n.label || getStencil(n.stencil).label;

const ORDER: readonly Match["is"][] = ["unsure", "new", "matched", "covered", "out"];
/** With more components than this, a menu fills when it's about to open. */
const MANY = 60;

/** Every name in the file with the component it is, each to be changed. */
function Matches({
  now,
  matching,
  nodes,
  onChoose,
}: {
  now: DiagramFile;
  matching: Matching;
  nodes: ReadonlyMap<string, DiagramNode>;
  onChoose(key: string, choice: Choice): void;
}) {
  // In the order they had when the list opened: a choice doesn't move the row under the pointer.
  const [order] = useState(() =>
    [...matching.parts]
      .sort((a, b) => ORDER.indexOf(matching.of.get(a.key)!.is) - ORDER.indexOf(matching.of.get(b.key)!.is))
      .map((p) => p.key),
  );
  const parts = new Map(matching.parts.map((p) => [p.key, p]));
  return (
    <div className="tu-matches" data-testid="traces-update-match-list">
      <p className="tu-covers">{t("tracesUpdate.matchesHint")}</p>
      <ul>
        {order.map((key, i) => (
          <MatchRow
            key={key}
            index={i}
            part={parts.get(key)!}
            match={matching.of.get(key)!}
            now={now}
            nodes={nodes}
            onChoose={onChoose}
          />
        ))}
      </ul>
    </div>
  );
}

function MatchRow({
  index,
  part,
  match,
  now,
  nodes,
  onChoose,
}: {
  index: number;
  part: Part;
  match: Match;
  now: DiagramFile;
  nodes: ReadonlyMap<string, DiagramNode>;
  onChoose(key: string, choice: Choice): void;
}) {
  const id = useId();
  const [filled, setFilled] = useState(now.nodes.length <= MANY);
  const mine = match.is === "matched" ? match.node : undefined;
  const fits = now.nodes.filter(
    (n) =>
      n.id === mine || (filled && (part.madeUp ? roleOf(n) === "source" : goesWith(part.kind, kindOfRole(roleOf(n))))),
  );
  const value = mine !== undefined ? `node:${mine}` : match.is === "unsure" ? "" : match.is === "new" ? "new" : "out";
  const fill = () => setFilled(true);
  return (
    <li>
      <label htmlFor={id}>{isolate(part.label)}</label>
      <select
        id={id}
        className="insp-input"
        value={value}
        onFocus={fill}
        onPointerDown={fill}
        onChange={(e) => {
          const to = e.target.value;
          onChoose(part.key, to === "new" || to === "out" ? to : { node: to.slice("node:".length) });
        }}
        aria-describedby={`${id}-why`}
        data-testid={`traces-update-match-${index}`}
        data-part={part.label}
      >
        {match.is === "unsure" && (
          <option value="" disabled>
            {t("tracesUpdate.chooseOne")}
          </option>
        )}
        <option value="new">{t("tracesUpdate.newComponent")}</option>
        <option value="out">{t("tracesUpdate.leaveOut")}</option>
        {fits.length > 0 && (
          <optgroup label={t("tracesUpdate.components")}>
            {fits.map((n) => (
              <option key={n.id} value={`node:${n.id}`}>
                {nameOf(n)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <small id={`${id}-why`}>{why(match, nodes)}</small>
    </li>
  );
}

function why(m: Match, nodes: ReadonlyMap<string, DiagramNode>): string {
  switch (m.is) {
    case "matched":
      return m.by === "you"
        ? t("tracesUpdate.byYou")
        : m.by === "import"
          ? t("tracesUpdate.byImport")
          : m.by === "name"
            ? t("tracesUpdate.byName")
            : t("tracesUpdate.byConnections");
    case "new":
      return m.by ? t("tracesUpdate.byYou") : t("tracesUpdate.byNone");
    case "unsure":
      return t("tracesUpdate.bySeveral", {
        names: formatList(m.nodes.slice(0, 5).map((id) => isolate(nameOf(nodes.get(id)!)))),
      });
    case "covered":
      return t("tracesUpdate.byCovered");
    case "out":
      return t("tracesUpdate.byYou");
  }
}
