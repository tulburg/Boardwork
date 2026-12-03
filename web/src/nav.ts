// Client-side navigation: links change the path without a reload, and the app re-renders.
import type { MouseEvent } from "react";

const listeners = new Set<() => void>();
export function onNavigate(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export function navigate(path: string) {
  history.pushState(null, "", path);
  for (const f of listeners) f();
}
// For <a href> clicks: plain left clicks navigate in place, modified clicks keep browser behavior.
export function linkClick(e: MouseEvent<HTMLAnchorElement>) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(e.currentTarget.getAttribute("href")!);
}
