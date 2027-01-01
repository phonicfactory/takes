import { useSyncExternalStore } from "react";

const watchOnline = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
export const useOnline = () => useSyncExternalStore(watchOnline, () => navigator.onLine);

/** The width at which app.css puts the deck beside the other pages. */
const wide = window.matchMedia("(min-width: 900px)");
const watchWide = (changed: () => void) => {
  wide.addEventListener("change", changed);
  return () => wide.removeEventListener("change", changed);
};
export const useWide = () => useSyncExternalStore(watchWide, () => wide.matches);
