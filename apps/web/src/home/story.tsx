"use client";
import { useEffect, useRef } from "react";
import type { Rack } from "@/rack/rack";
import { Header } from "@/ui/header";
import { useLamp } from "@/ui/theme";
import { SCENES } from "./scenes";

/** Fixed 3D rack behind normal scrolling text. The text is laid out twice, and the lamp uncovers the second copy. */
export function Story() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const rack = useRef<Rack | null>(null);
  const lit = useLamp();

  useEffect(() => {
    const el = root.current!;
    const sections = [...el.querySelectorAll<HTMLElement>(".scene")];
    const pins = sections.map((s) => s.querySelector<HTMLElement>(".pin")!);
    const lights = pins.map((p) => p.querySelector<HTMLElement>(".layer.uv")!);
    const header = el.querySelector<HTMLElement>(".top.uv")!;
    const stage = el.querySelector<HTMLElement>(".stage")!;
    const counter = [...el.querySelectorAll<HTMLElement>("[data-rush-count]")];
    let tops: number[] = [];
    let gone = false;
    const measure = () => {
      tops = [...sections.map((s) => s.offsetTop), el.offsetHeight];
      place(false);
    };
    const place = (now: boolean) => {
      const y = scrollY;
      let i = sections.length - 1;
      while (i > 0 && tops[i] > y) i--;
      const s = i + Math.min(1, (y - tops[i]) / (tops[i + 1] - tops[i]));
      rack.current?.goTo(Math.min(s, 7.6), now);
      const past = y > tops[tops.length - 1] + 10;
      stage.style.visibility = past ? "hidden" : "";
      stage.classList.toggle("dim", s > 0.45);
      rack.current?.pause(past);
      header.style.visibility = past ? "hidden" : "";
      const rush = Math.min(1, Math.max(0, (s - 5) / 0.34));
      el.style.setProperty("--rush", String(rush));
      for (const c of counter) c.textContent = new Intl.NumberFormat("en-IN").format(Math.round(17441 * rush ** 1.5));
    };
    const onScroll = () => place(false);
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const onCalm = () => rack.current?.setCalm(calm.matches);
    const onMove = (e: PointerEvent) => rack.current?.point({ x: e.clientX, y: e.clientY });
    const onLeave = () => rack.current?.point(null);
    const onUp = (e: PointerEvent) => e.pointerType !== "mouse" && rack.current?.point(null);

    const onLamp = (x: number, y: number, r: number) => {
      const boxes = pins.map((p) => p.getBoundingClientRect().top);
      boxes.forEach((top, i) => {
        lights[i].style.clipPath =
          top < innerHeight && top > -innerHeight
            ? `circle(${r.toFixed(1)}px at ${x.toFixed(1)}px ${(y - top).toFixed(1)}px)`
            : "circle(0 at 0 0)";
      });
      header.style.clipPath = `circle(${r.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`;
    };

    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);
    document.documentElement.addEventListener("pointerleave", onLeave);
    calm.addEventListener("change", onCalm);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();

    const still = () => {
      stage.classList.add("still");
      canvas.current?.classList.remove("ready");
      // the second copy of the words exists only for the lamp
      for (const l of [...lights, header]) l.style.clipPath = "circle(0 at 0 0)";
      const old = rack.current;
      rack.current = null;
      old?.dispose();
    };
    // Words first: the 3D code loads once the page is idle.
    const start = async () => {
      const { canDraw3d, createRack } = await import("@/rack/rack");
      if (!canDraw3d()) return still();
      await document.fonts.ready;
      if (gone) return;
      const family = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").split(",")[0].trim();
      await document.fonts.load(`700 40px ${family}`).catch(() => {});
      const made = await createRack({ canvas: canvas.current!, monoFont: family, onLamp, onTooSlow: still });
      if (gone) return made.dispose();
      rack.current = made;
      onCalm();
      made.setUv(document.documentElement.dataset.theme === "uv");
      place(true);
      canvas.current?.classList.add("ready");
      document.documentElement.dataset.rack = "ready";
    };
    start().catch(still);
    return () => {
      gone = true;
      removeEventListener("scroll", onScroll);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      calm.removeEventListener("change", onCalm);
      observer.disconnect();
      rack.current?.dispose();
      rack.current = null;
    };
  }, []);

  useEffect(() => rack.current?.setUv(lit), [lit]);

  return (
    <div ref={root} className="storyroot">
      <div className="stage">
        <canvas ref={canvas} aria-hidden="true" />
      </div>
      <Header />
      <Header ghost className="uv" />
      <div className="story">
        {SCENES.map(({ id, Copy, describe }, i) => (
          <section key={id} id={id} className={`scene ${i === SCENES.length - 1 ? "last" : ""}`}>
            <div className="pin">
              <div className="layer">
                <Copy />
              </div>
              <div className="layer uv" aria-hidden="true" inert>
                <Copy />
              </div>
              <p className="sr">{describe}</p>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
