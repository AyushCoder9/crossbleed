"use client";
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const read = () => document.documentElement.dataset.theme === "uv";
export function setLamp(on: boolean) {
  if (on) document.documentElement.dataset.theme = "uv";
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem("lamp", on ? "on" : "off");
  } catch {}
  for (const f of listeners) f();
}
/** true when the whole page is lit by the lamp (the dark theme) */
export const useLamp = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    read,
    () => false,
  );
