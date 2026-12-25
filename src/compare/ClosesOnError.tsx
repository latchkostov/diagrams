import { Component, type ReactNode } from "react";
import { t } from "../i18n";
import { toast } from "../interop/ui/toast";

/** This renders outside the view's own boundary (App.tsx), so an error here would take the canvas and its undo along. */
export class ClosesOnError extends Component<{ onClose(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onClose();
    toast.error(t("compare.failed"));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
