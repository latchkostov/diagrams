import { useState } from "react";
import { t } from "../../i18n";
import { commentCount, withoutComments } from "../../model/comments";
import type { DiagramFile } from "../../model/types";
import { Glyph } from "./glyphs";

// What each way out says about the review comments, where the person chooses it. Only for a diagram that has any.

/** For a link: the diagram to send, with its comments or without, and the checkbox that decides. */
export function useCommentsChoice(diagram: DiagramFile) {
  const [include, setInclude] = useState(true);
  const [without] = useState(() => withoutComments(diagram));
  const comments = commentCount(diagram.comments);
  return {
    // Without one to read there's nothing to ask, and nothing of deleted ones goes along unasked.
    sent: comments && include ? diagram : without,
    choice: comments > 0 && (
      <label className="ix-check">
        <input
          type="checkbox"
          checked={include}
          onChange={(e) => setInclude(e.target.checked)}
          data-testid="share-include-comments"
        />
        {t("fileDialog.includeComments", { count: comments })}
      </label>
    ),
  };
}

/** For an embed or Interactive HTML: they never go along. */
export const CommentsLeftOut = ({ diagram }: { diagram: DiagramFile }) =>
  commentCount(diagram.comments) > 0 && (
    <div className="ix-callout" data-testid="comments-left-out">
      <Glyph name="info" size={15} />
      <span>{t("fileDialog.commentsLeftOut")}</span>
    </div>
  );
