import type { CSSProperties } from "react";
import { StencilAbout } from "../components/StencilAbout";
import { StencilIcon } from "../components/StencilIcon";
import { t, useLocale } from "../i18n";
import { stencilLabel, vendorLabel } from "../i18n/stencils";
import { STENCIL_EDUCATION_IDS } from "../stencils/educationIds";
import { getStencil } from "../stencils/registry";

/** Lab showcase for all canonical stencil education entries (P8 + P9). */
export function StencilEducationLab() {
  useLocale();
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
        gap: 16,
        padding: 16,
        maxWidth: 1120,
      }}
      data-testid="lab-stencil-education"
    >
      {STENCIL_EDUCATION_IDS.map((id) => {
        const stencil = getStencil(id);
        return (
          <article
            key={id}
            data-testid={`lab-stencil-education-${id}`}
            style={
              {
                "--accent": stencil.accent,
                border: "1px solid var(--line)",
                borderRadius: 10,
                padding: 16,
                background: "var(--surface)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              } as CSSProperties
            }
          >
            <header style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="palette-tile" aria-hidden>
                <StencilIcon stencil={stencil} size={20} />
              </span>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650, color: "var(--text)" }}>
                  {stencilLabel(stencil)}
                </h2>
                <div style={{ fontSize: 12, color: "var(--text-3)" }}>
                  {vendorLabel(stencil.vendor)} · <code>{id}</code>
                </div>
              </div>
            </header>
            <h3 style={{ margin: 0, fontSize: 12, fontWeight: 600, color: "var(--text-3)" }}>{t("inspector.about")}</h3>
            <StencilAbout stencilId={id} testIdPrefix={`lab-${id}`} />
          </article>
        );
      })}
    </div>
  );
}
