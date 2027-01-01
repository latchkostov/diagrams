import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { notify, toast as toasts } from "../interop/ui/toast";
import { t } from "../i18n/core";

// Code that isn't needed for the first view loads on first use, and earlier on intent: when the menu that
// leads to it opens, on hover, or once the app is idle. Everything lazy goes through these helpers, so each
// piece is downloaded once, a failed download can be retried where it failed, and nothing that has already
// loaded waits a frame to show.

/** `load`, called at most once at a time: the result is shared, and a failure is forgotten so the next call retries. */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let request: Promise<T> | undefined;
  return () =>
    (request ??= load().catch((error: unknown) => {
      request = undefined;
      throw error;
    }));
}

/** Where a lazy component's download is, for what stands in for it until it arrives. */
export interface LoadStatus {
  /** The download failed: `retry` starts it again (the component stays mounted). */
  failed: boolean;
  retry(): void;
}

/** What renders while the code downloads, or after the download failed: given the component's own props. */
export type Placeholder<P> = (props: P, status: LoadStatus) => ReactNode;

export type LazyComponent<P> = ((props: P) => ReactNode) & {
  /** Starts the download without waiting for it (safe to call often). */
  preload(): void;
};

/** What starts each failed download again, and the toasts that said so. */
const failures = new Set<() => void>();
const notices: number[] = [];
/** The failures of something a person asked for once: they go with the last toast, unlike a part still on screen. */
const asked = new Set<() => void>();
/** Toasts with a Retry that can still be reached: showing, or waiting behind another one or an open dialog. */
let reachable = 0;

/**
 * Starts every failed download again: only one toast shows at a time, so any Retry stands for all of them. `focus`
 * puts the keyboard back first, for the surface whose Retry it was.
 */
export function retryFailed(focus?: () => void) {
  focus?.();
  const all = [...failures];
  all.forEach(loadRecovered);
  for (const retry of all) retry();
}

/**
 * Says a download failed, in a toast with Retry: the way back ships with the app, not what failed. `retry` stays
 * listed, whichever toast is showing, until a Retry runs it or `loadRecovered` drops it. `focus` is for this toast's own
 * Retry. `once`: someone asked for it (a room to open), so dismissing the toast, or letting it expire, drops it too: a
 * Retry for something else later must not bring it back. `takesFocus`: the toast's Retry takes the keyboard.
 */
export function loadFailed(retry: () => void, focus?: () => void, once?: boolean, takesFocus?: boolean) {
  failures.add(retry);
  if (once) asked.add(retry);
  // Counted first: this toast may replace the last one, whose Retry it then stands for, so nothing is given up.
  reachable++;
  notices.push(
    notify(t("ai.loadFailed"), {
      kind: "error",
      recovery: true,
      action: { label: t("common.retry"), run: () => retryFailed(focus), testId: "lazy-load-retry", focus: takesFocus },
      onDismiss: () => --reachable || asked.forEach(loadRecovered),
    }),
  );
}

/** `retry`'s download started again or isn't wanted any more. The toast goes with the last one. */
export function loadRecovered(retry: () => void) {
  asked.delete(retry);
  if (failures.delete(retry) && !failures.size) for (const id of notices.splice(0)) toasts.dismiss(id);
}

/**
 * `loadFailed` for a download that belongs to something that can end (editing, an open card): one offer to Retry at a
 * time, taken back when that ends or when it is asked for again.
 */
export function retryOffer() {
  let offered: (() => void) | undefined;
  const withdraw = () => {
    if (offered) loadRecovered(offered);
    offered = undefined;
  };
  return {
    make(retry: () => void, takesFocus?: boolean) {
      withdraw();
      loadFailed((offered = retry), undefined, true, takesFocus);
    },
    withdraw,
    /** Whether Retry can still be reached. */
    get standing() {
      return !!offered && failures.has(offered);
    },
  };
}

/**
 * A component whose code loads on first render, or earlier with `preload()`. Once loaded it renders in the
 * same frame as whatever shows it. Until then it renders `placeholder` (a dialog passes a modal frame that
 * Esc and Close dismiss), never blanking the view around it. A failed download is recoverable where it is:
 * the placeholder offers Retry, or, without one (or with `toast`: a placeholder that only says it's loading), a toast
 * does; unmounting and mounting again retries too.
 */
export function lazyComponent<P extends object>(
  load: () => Promise<ComponentType<P>>,
  placeholder?: Placeholder<P>,
  toast = !placeholder,
): LazyComponent<P> {
  let loaded: ComponentType<P> | undefined;
  const get = loadOnce(() =>
    load().then((component) => {
      loaded = component;
      return component;
    }),
  );
  function Lazy(props: P) {
    // Components are functions: `() => component` keeps useState from calling them.
    const [component, setComponent] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (component || failed) return;
      let active = true;
      get().then(
        (c) => active && setComponent(() => c),
        (error: unknown) => {
          console.error("[diagrams] lazy load failed", error);
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [component, failed]);
    const retry = useCallback(() => setFailed(false), []);
    // Without a placeholder that offers Retry, the failure is reported (with Retry) in a toast.
    useEffect(() => {
      if (!failed || !toast) return;
      loadFailed(retry);
      return () => loadRecovered(retry);
    }, [failed, retry]);
    if (component) {
      const Component = component;
      return <Component {...props} />;
    }
    return placeholder ? placeholder(props, { failed, retry }) : null;
  }
  Lazy.preload = () => void get().catch(() => {});
  return Lazy;
}

/**
 * Runs `fn` when the browser is next idle after `delay` ms (2 s later at the latest), so background
 * downloads start once the first view is up instead of competing with it. Returns a cancel function.
 */
export function whenIdle(fn: () => void, delay = 1500): () => void {
  let cancel = () => {};
  const timer = setTimeout(() => {
    if (typeof requestIdleCallback !== "function") return fn();
    const id = requestIdleCallback(fn, { timeout: 2000 });
    cancel = () => cancelIdleCallback(id);
  }, delay);
  return () => {
    clearTimeout(timer);
    cancel();
  };
}
