import { useEffect, useState } from "react";
import type { Played, PlayOptions } from "./sealed";

const noop = () => {};
/** Lets the page paint and answer between two simulated seconds. A tab in the background has a second's wait per timer. */
const breathe = async () => {
  if (!document.hidden) await new Promise<void>((resolve) => setTimeout(resolve));
};

/**
 * The run on screen, once it has got to where a person comes in. It begins again when `play` changes, and after `lasts`.
 * Until the next one is there the last one stays. `play` must be stable.
 */
export function usePlayed(play: (options: PlayOptions) => Promise<Played>, lasts: number): Played | undefined {
  const [round, setRound] = useState(0);
  const [played, setPlayed] = useState<Played>();
  useEffect(() => {
    let current = true;
    let running: Played | undefined;
    let unfollow = noop;
    void play({ pause: breathe, stopped: () => !current }).then((next) => {
      if (!current) return next.controller.dispose();
      running = next;
      const ended = next.controller.subscribe(() => {
        if (next.controller.snapshot().time >= lasts) setRound((n) => n + 1);
      });
      const stop = next.crossings.follow(next.controller);
      unfollow = () => {
        ended();
        stop();
      };
      setPlayed(next);
    });
    return () => {
      current = false;
      unfollow();
      running?.controller.dispose();
    };
  }, [play, lasts, round]);
  return played;
}
