"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Asks for the page again every 2 seconds while a run is going and the tab is in front. Stops by itself after an hour. */
export function Live() {
  const router = useRouter();
  useEffect(() => {
    let left = 1800;
    const t = setInterval(() => {
      if (left-- <= 0) return clearInterval(t);
      if (!document.hidden) router.refresh();
    }, 2000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
