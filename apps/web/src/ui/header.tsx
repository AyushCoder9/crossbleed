"use client";
import Link from "next/link";
import { setLamp, useLamp } from "./theme";
import { Valve } from "./valve";

export function Header({ ghost = false, className = "" }: { ghost?: boolean; className?: string }) {
  const lit = useLamp();
  return (
    <header className={`top ${className}`} aria-hidden={ghost || undefined} inert={ghost || undefined}>
      <Link href="/" className="brand">
        <Valve size={30} />
        Crossbleed
      </Link>
      <Link href="/demo">Demo</Link>
      <Link href="/docs">Docs</Link>
      <Link href="/app" className="hide-s" prefetch={false}>
        Projects
      </Link>
      <button
        type="button"
        className={`lampswitch ${lit ? "on" : ""}`}
        aria-label="Lamp"
        aria-pressed={lit}
        onClick={() => setLamp(!lit)}
      >
        <i aria-hidden="true" />
        <span>
          <span className="hide-s">Lamp </span>
          {lit ? "on" : "off"}
        </span>
      </button>
    </header>
  );
}
