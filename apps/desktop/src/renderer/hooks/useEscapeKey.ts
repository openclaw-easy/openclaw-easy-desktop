import { useEffect } from "react";

/** Runs `handler` on Escape while `active`, before the focused control sees the key. */
export function useEscapeKey(handler: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // Input methods for Chinese and Japanese use Escape to drop a suggestion.
      if (e.key === "Escape" && !e.isComposing) {
        e.stopPropagation();
        handler();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [handler, active]);
}
