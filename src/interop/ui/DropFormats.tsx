import { t } from "../../i18n";
import { Glyph } from "./glyphs";

/** The files the drop target accepts. */
export const DropFormats = () => (
  <>
    <span className="ix-drop-formats">
      <span>
        <Glyph name="json" size={14} /> {".diagram.json"}
      </span>
      <span>
        <Glyph name="drawio" size={14} /> {".drawio · .xml"}
      </span>
      <span>
        <Glyph name="mermaid" size={14} /> {".mmd"}
      </span>
      <span>
        <Glyph name="file" size={14} /> {"docker-compose.yml"}
      </span>
      <span>
        <Glyph name="file" size={14} /> {"Kubernetes"}
      </span>
      <span>
        <Glyph name="file" size={14} /> {"AsyncAPI"}
      </span>
      <span>
        <Glyph name="file" size={14} /> {t("fileType.terraformPlan")}
      </span>
      <span>
        <Glyph name="file" size={14} /> {t("fileType.traces")}
      </span>
      <span>
        <Glyph name="file" size={14} /> {".csv"}
      </span>
    </span>
    <span className="ix-drop-hint">{t("fileDialog.dropHint")}</span>
  </>
);
