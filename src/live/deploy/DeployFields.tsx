import { useState, type ReactNode, type RefObject } from "react";
import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import { plainPercent } from "../../i18n/plain";
import type { DeployFault } from "../../model/faults";
import { DEPLOY_DEFAULTS, deployKind, deployStrategies } from "../../model/deploy";
import type { DiagramFile } from "../../model/types";
import { ReadoutDisclosure } from "../ReadoutDisclosure";
import { strategyHint, strategyName } from "./words";

type Setting = keyof typeof DEPLOY_DEFAULTS;

/** A choice with a few usual values, and whatever else a file holds. */
function Choice({
  label,
  value,
  values,
  words,
  testId,
  onChange,
}: {
  label: string;
  value: number;
  values: readonly number[];
  words: (value: number) => string;
  testId: string;
  onChange(value: number): void;
}) {
  const all = values.includes(value) ? values : [...values, value].sort((a, b) => a - b);
  return (
    <label>
      <span>{label}</span>
      <select value={value} data-testid={testId} onChange={(e) => onChange(Number(e.target.value))}>
        {all.map((v) => (
          <option key={v} value={v}>
            {words(v)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A number with limits. While it is typed it shows what was typed (empty: the default), and once left what counts. */
function NumberField({
  label,
  value,
  min,
  max,
  step,
  testId,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  testId: string;
  onChange(value: number | undefined): void;
}) {
  const [typed, setTyped] = useState<string>();
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={typed ?? value}
        data-testid={testId}
        onChange={(e) => {
          const next = e.target.valueAsNumber;
          setTyped(e.target.value);
          onChange(Number.isFinite(next) ? Math.min(max, Math.max(min, next)) : undefined);
        }}
        onBlur={() => setTyped(undefined)}
      />
    </label>
  );
}

/** What a deployment is: how it goes out, and what the new version is like. The rest waits under More settings. */
export function DeployFields({
  fault,
  diagram,
  testId,
  onChange,
  first,
  timeline = false,
}: {
  fault: DeployFault;
  diagram: DiagramFile;
  testId: string;
  onChange(fault: DeployFault): void;
  first?: RefObject<HTMLSelectElement | null>;
  /** In a saved simulation, a step can also roll the new version back. */
  timeline?: boolean;
}) {
  useLocale();
  const node = diagram.nodes.find((n) => n.id === fault.node);
  const traffic = !!node && deployKind(node.stencil) === "traffic";
  const strategies: DeployFault["strategy"][] = [...(node ? deployStrategies(node.stencil) : deployStrategies(""))];
  if (timeline) strategies.push("undo");
  if (!strategies.includes(fault.strategy)) strategies.unshift(fault.strategy);
  // A setting left at its default isn't written into the file.
  const set = (patch: Partial<DeployFault>) => {
    const defaults: Record<string, unknown> = { ...DEPLOY_DEFAULTS, factor: 1, rate: 0 };
    const kept = Object.entries({ ...fault, ...patch }).filter(
      ([key, value]) => value !== undefined && value !== defaults[key],
    );
    onChange(Object.fromEntries(kept) as unknown as DeployFault);
  };
  const number = (key: Setting, label: string, max: number, unit = 1, min = 0): ReactNode => (
    <NumberField
      key={`${key}:${fault.node}`}
      label={label}
      value={(fault[key] ?? DEPLOY_DEFAULTS[key]) / unit}
      min={min}
      max={max}
      step={unit === 1 ? 1 : 0.5}
      testId={`${testId}-${key}`}
      onChange={(value) => set({ [key]: value === undefined ? undefined : value * unit })}
    />
  );
  const undo = fault.strategy === "undo";
  return (
    <div className="lv-deploy">
      <label>
        <span>{t("deploy.strategy")}</span>
        <select
          ref={first}
          value={fault.strategy}
          data-testid={`${testId}-strategy`}
          aria-describedby={`${testId}-hint`}
          onChange={(e) => {
            const strategy = e.target.value as DeployFault["strategy"];
            if (strategy === "undo") onChange({ kind: "deploy", node: fault.node, strategy });
            else set({ strategy });
          }}
        >
          {strategies.map((s) => (
            <option key={s} value={s}>
              {strategyName(s)}
            </option>
          ))}
        </select>
      </label>
      <p className="lv-deploy-hint" id={`${testId}-hint`} data-testid={`${testId}-hint`}>
        {strategyHint(fault.strategy, traffic)}
      </p>
      {!undo && (
        <>
          <Choice
            label={t("deploy.speed")}
            value={fault.factor ?? 1}
            values={[1, 2, 5, 10]}
            words={(factor) => (factor === 1 ? t("deploy.sameSpeed") : t("deploy.slower", { factor }))}
            testId={`${testId}-factor`}
            onChange={(factor) => set({ factor: factor as DeployFault["factor"] })}
          />
          <Choice
            label={t("deploy.failures")}
            value={Math.round((fault.rate ?? 0) * 1000) / 10}
            values={[0, 10, 50, 100]}
            words={(value) => (value === 0 ? t("deploy.noFailures") : plainPercent(value))}
            testId={`${testId}-rate`}
            onChange={(value) => set({ rate: value / 100 })}
          />
          <Choice
            label={t("deploy.rollback")}
            value={fault.rollbackAt ?? Infinity}
            values={[1, 5, 20, Infinity]}
            words={(value) =>
              value === Infinity ? t("deploy.never") : t("deploy.moreThan", { percent: plainPercent(value) })
            }
            testId={`${testId}-rollback`}
            onChange={(value) => set({ rollbackAt: Number.isFinite(value) ? value : undefined })}
          />
          <ReadoutDisclosure title={t("deploy.more")} testId={`${testId}-more`}>
            <div className="lv-deploy-more">
              {number("watchMs", t("deploy.watch"), 600, 1000)}
              {fault.strategy === "canary" && number("share", t("deploy.share"), 100, 1, 1)}
              {!traffic && !node?.props?.resources && number("startMs", t("deploy.start"), 600, 1000)}
              {!traffic && (fault.strategy === "rolling" || fault.strategy === "canary") && (
                <>
                  {number("surge", t("deploy.surge"), 100)}
                  {number("unavailable", t("deploy.unavailable"), 100)}
                </>
              )}
            </div>
            {!traffic && !!node?.props?.resources && <p className="lv-deploy-hint">{t("deploy.startOwn")}</p>}
            <p className="lv-deploy-hint">{t("deploy.simulated")}</p>
          </ReadoutDisclosure>
        </>
      )}
    </div>
  );
}
