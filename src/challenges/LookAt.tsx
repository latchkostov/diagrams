import { useId, type ReactNode } from "react";
import { msg, t } from "../i18n";
import type { Trouble } from "./types";

// The two halves of an answer, in the panel of an incident and of a practice: where it is, and what's wrong there.

export interface Suspect {
  id: string;
  name: string;
}

/** Everything that can be looked at. The way in for a keyboard or a screen reader; a click on the diagram sets it too. */
export function LookAt({
  components,
  connections,
  looking,
  onLook,
  children,
}: {
  components: readonly Suspect[];
  connections: readonly Suspect[];
  looking?: string;
  onLook(id: string): void;
  /** The numbers of what is looked at. */
  children?: ReactNode;
}) {
  const id = useId();
  const options = (all: readonly Suspect[]) =>
    all.map((s) => (
      <option key={s.id} value={s.id}>
        {s.name}
      </option>
    ));
  return (
    <>
      <h2>
        <label htmlFor={id}>{t("challenge.onCall.look")}</label>
      </h2>
      <select
        id={id}
        className="on-call-select"
        aria-describedby={`${id}-hint`}
        data-testid="on-call-look"
        value={looking ?? ""}
        onChange={(event) => onLook(event.target.value)}
      >
        <option value="" disabled>
          {t("challenge.onCall.choose")}
        </option>
        <optgroup label={t("challenge.onCall.components")}>{options(components)}</optgroup>
        <optgroup label={t("challenge.onCall.connections")}>{options(connections)}</optgroup>
      </select>
      <p className="challenge-quiet on-call-hint" id={`${id}-hint`}>
        {t("challenge.onCall.lookHint")}
      </p>
      {children}
    </>
  );
}

const TROUBLE: Record<Trouble, () => string> = {
  slow: msg("challenge.onCall.slow"),
  errors: msg("challenge.onCall.errors"),
  cut: msg("challenge.onCall.cut"),
};

export function TroubleChoice({
  troubles,
  trouble,
  onSay,
}: {
  troubles: readonly Trouble[];
  trouble?: Trouble;
  onSay(trouble: Trouble): void;
}) {
  const name = useId();
  return (
    <fieldset className="on-call-trouble" data-testid="on-call-trouble">
      <legend>{t("challenge.onCall.trouble")}</legend>
      {troubles.map((kind) => (
        <label key={kind}>
          <input
            type="radio"
            name={name}
            value={kind}
            checked={trouble === kind}
            data-testid={`on-call-trouble-${kind}`}
            onChange={() => onSay(kind)}
          />
          {TROUBLE[kind]()}
        </label>
      ))}
    </fieldset>
  );
}
