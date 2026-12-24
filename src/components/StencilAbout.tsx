import "../styles/stencil-about.css";
import { t, useLocale } from "../i18n";
import { stencilEducation } from "../stencils/education";

export interface StencilAboutProps {
  stencilId: string;
  testIdPrefix?: string;
}

/** Shared three-part stencil education readout: what it does, what limits it, and how to fix problems. */
export function StencilAbout({ stencilId, testIdPrefix = "stencil" }: StencilAboutProps) {
  useLocale();
  const entry = stencilEducation(stencilId);
  if (!entry) return null;
  return (
    <dl className="stencil-about" data-testid={`${testIdPrefix}-about-content`}>
      <div className="stencil-about-item" data-testid={`${testIdPrefix}-about-does`}>
        <dt>{t("stencil.education.doesHeading")}</dt>
        <dd>{entry.does()}</dd>
      </div>
      <div className="stencil-about-item" data-testid={`${testIdPrefix}-about-limits`}>
        <dt>{t("stencil.education.limitsHeading")}</dt>
        <dd>{entry.limits()}</dd>
      </div>
      <div className="stencil-about-item" data-testid={`${testIdPrefix}-about-fix`}>
        <dt>{t("stencil.education.fixHeading")}</dt>
        <dd>{entry.fix()}</dd>
      </div>
    </dl>
  );
}
