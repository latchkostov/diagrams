/* eslint-disable react-refresh/only-export-components -- The search belongs with the section that lists what it finds. */
import { useState } from "react";
import { Icon } from "../components/Icon";
import { t, useLocale } from "../i18n";
import { formatNumber } from "../i18n/number";
import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent } from "../lib/lazyLoad";
import { scoreQuery } from "../palette/fuzzy";
import type { PatternId } from "../patterns/catalog";
import { patternMetadata, patternWords } from "../patterns/metadata";

const List = lazyComponent(
  () => withCatalogs(["stencils", "patterns"], import("../patterns/PatternList")).then((m) => m.PatternList),
  (_props, { failed, retry }) => (
    <p className="palette-empty" role="status" data-testid="patterns-loading">
      {failed ? (
        <>
          {t("ai.loadFailed")}{" "}
          <button type="button" className="link-btn" onClick={retry} data-testid="patterns-retry">
            {t("common.retry")}
          </button>
        </>
      ) : (
        t("pattern.loading")
      )}
    </p>
  ),
);

/** Patterns by name or by the problem they solve, best first. */
export function matchPatterns(q: string, _locale: string): PatternId[] {
  return patternMetadata
    .map((p) => ({ id: p.id, score: scoreQuery(q, { label: p.title(), keywords: patternWords(p) }) }))
    .filter((p) => p.score >= 40)
    .sort((a, b) => b.score - a.score)
    .map((p) => p.id);
}

/**
 * Ready-made pieces of architecture (src/patterns), in the stencil drawer. Folded until someone wants one; what is in
 * it downloads then. With `ids`, what a search found.
 */
export function PatternSection({
  ids,
  first,
  onAdd,
}: {
  ids?: readonly PatternId[];
  /** Enter in the search adds the first of these: no stencil comes before them. */
  first?: boolean;
  onAdd: (id: PatternId) => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const list = <List ids={ids ?? patternMetadata.map((p) => p.id)} onAdd={onAdd} />;
  if (ids)
    return (
      <section data-testid="palette-patterns">
        <h3 className="palette-results-head">
          {t("pattern.patterns")}
          {first && <span>{t("library.enterAddsTheFirst")}</span>}
        </h3>
        {list}
      </section>
    );
  return (
    <section className={`palette-sec${open ? "" : " is-closed"}`} data-testid="palette-patterns">
      <h3>
        <button
          className="palette-sec-head"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          onPointerEnter={() => List.preload()}
          data-testid="palette-section-patterns"
        >
          <Icon name="chevron-right" size={12} />
          <span>{t("pattern.patterns")}</span>
          <span className="palette-sec-count">{formatNumber(patternMetadata.length, { useGrouping: false })}</span>
        </button>
      </h3>
      {open && list}
    </section>
  );
}
