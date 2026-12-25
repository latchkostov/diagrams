/** Said once, after an example was copied. The words are here at once; keeping clear of the bars loads after them. */
export const CopyNotice = ({ text }: { text: string }) => (
  <div
    className="example-copy-notice"
    role="status"
    data-testid="example-copy-notice"
    data-editor-overlay
    ref={(node) => {
      let stop: (() => void) | undefined;
      let gone = false;
      import("./copyNoticePlace").then(
        (m) => {
          if (!gone && node) stop = m.placeCopyNotice(node);
        },
        () => {},
      );
      return () => {
        gone = true;
        stop?.();
      };
    }}
  >
    {text}
  </div>
);
