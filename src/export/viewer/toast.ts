import { modalLayers } from "../../lib/modalLayers";
import type { NotifyOptions, ToastKind } from "../../interop/ui/toast";
import type { ToastRuntime } from "../../interop/ui/toastRuntime";

// Both viewer roots import Toaster statically: its runtime installs before any user interaction.
// No renderer download, ingress queue or editor history can exist here. Keep the shared runtime
// and renderer for modal feedback, engagement, Retry actions, recording and sequence exports.
let runtime: ToastRuntime;
let seq = 0;
const listeners = new Set<() => void>();
function emit() {
  listeners.forEach((listener) => listener());
}
export function installToastRuntime(store: ToastRuntime) {
  runtime = store;
  return emit;
}
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Required by the shared runtime's Undo guard; viewers have no editing history to invalidate.
export const HISTORY_PENDING = "pending";
const none = () => {};
function show(kind: ToastKind, text: string, options: Omit<NotifyOptions, "kind"> = {}) {
  return runtime.show({
    ...options,
    id: ++seq,
    kind,
    text,
    layer: modalLayers.top?.feedback ? modalLayers.top.id : undefined,
  });
}
export const toast = {
  info: (text: string, options?: NotifyOptions) => show("info", text, options),
  success: (text: string, options?: NotifyOptions) => show("success", text, options),
  error: (text: string, options?: NotifyOptions) => show("error", text, options),
  dismiss: (id?: number) => runtime.dismiss(id),
  invalidateUndo: none,
  dismissUndo: none,
};
export function notify(text: string, options: NotifyOptions = {}) {
  return show(options.kind ?? "info", text, options);
}
