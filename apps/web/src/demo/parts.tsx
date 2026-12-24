"use client";
import { useEffect, useRef, useState } from "react";
import type { PageView, SeenMark } from "@/bench/protocol";
import { SHOPS, shopById } from "@/lib/shops";
import { ShopShape } from "@/ui/shape";

export const inr = (paise: number) =>
  `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(paise / 100)}`;
export const count = (n: number) => new Intl.NumberFormat("en-IN").format(n);

export function ShopName({ id }: { id: number }) {
  return (
    <span className="shopname">
      <ShopShape id={id} />
      {shopById(id)?.short ?? "nobody"}
    </span>
  );
}

/** Text with every mark coloured by its owner. */
function Marked({ text, marks, lit }: { text: string; marks: SeenMark[]; lit: boolean }) {
  const hit = marks.find((m) => text.includes(m.mark));
  if (!hit || !lit) return <>{text}</>;
  const at = text.indexOf(hit.mark);
  return (
    <>
      {text.slice(0, at)}
      <b className={`owned c${hit.company}`}>
        <ShopShape id={hit.company} size={11} />
        {hit.mark}
      </b>
      {text.slice(at + hit.mark.length)}
    </>
  );
}
const show = (v: unknown) =>
  v === null || v === undefined ? "none" : typeof v === "object" ? JSON.stringify(v) : String(v);

function Records({ view, lit, moved }: { view: PageView; lit: boolean; moved?: Set<string> }) {
  let data: unknown;
  try {
    data = JSON.parse(view.body);
  } catch {
    return <p className="mono">{view.body}</p>;
  }
  const cell = (path: string, v: unknown) => (
    <span className={moved?.has(path) ? "moved" : undefined}>
      <Marked text={show(v)} marks={view.marks} lit={lit} />
    </span>
  );
  if (Array.isArray(data) && data.length && typeof data[0] === "object") {
    const keys = Object.keys(data[0] as object);
    return (
      <table className="records">
        <thead>
          <tr>
            {keys.map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((r, i) => (
            <tr key={(r as { id?: number }).id ?? i}>
              {keys.map((k) => (
                <td key={k}>{cell(`${i}.${k}`, (r as Record<string, unknown>)[k])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (Array.isArray(data))
    return (
      <ol className="ranks">
        {data.length ? (
          data.map((v, i) => <li key={String(v)}>{cell(String(i), `receipt ${v}`)}</li>)
        ) : (
          <li>Nothing here</li>
        )}
      </ol>
    );
  return (
    <dl className="fields">
      {Object.entries(data as object).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{cell(k, v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Which cells differ between two replies. */
export function movedCells(a: PageView, b: PageView): Set<string> {
  const flat = (text: string) => {
    const out = new Map<string, string>();
    const walk = (v: unknown, p: string) => {
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k);
      else out.set(p, String(v));
    };
    try {
      walk(JSON.parse(text), "");
    } catch {}
    return out;
  };
  const [x, y] = [flat(a.body), flat(b.body)];
  const own = new Set(["loadedAt", "reference"]); // clocks and request numbers change by themselves
  return new Set([...new Set([...x.keys(), ...y.keys()])].filter((k) => !own.has(k) && x.get(k) !== y.get(k)));
}

/** One page of the sample app, printed as a sheet. The pointer is a lamp that shows whose data is on it. */
export function Sheet({
  title,
  view,
  moved,
  lampOn,
}: {
  title: string;
  view: PageView;
  moved?: Set<string>;
  lampOn: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [lamp, setLamp] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (lampOn) setLamp(null);
  }, [lampOn]);
  const move = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    setLamp({ x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const clip = lampOn ? "none" : lamp ? `circle(92px at ${lamp.x}px ${lamp.y}px)` : "circle(0 at 0 0)";
  const face = (lit: boolean) => (
    <>
      <div className="sheethead">
        <span>{title}</span>
        <span className={view.status < 400 ? "" : "refused"}>{view.status}</span>
      </div>
      <Records view={view} lit={lit} moved={moved} />
    </>
  );
  return (
    <div ref={box} className="sheet" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setLamp(null)}>
      <div className="face day">{face(false)}</div>
      <div className="face lit uv" aria-hidden={!lampOn} style={{ clipPath: clip }}>
        {face(true)}
      </div>
      {lamp && !lampOn ? <i className="beam" style={{ left: lamp.x, top: lamp.y }} aria-hidden="true" /> : null}
    </div>
  );
}
/** The people on a page, in words. */
export function Whose({ view, viewer }: { view: PageView; viewer: number }) {
  const shops = [...new Set(view.marks.map((m) => m.company))].sort();
  if (!shops.length)
    return (
      <p className="quiet">
        {view.status >= 400
          ? "The app refused, so nobody’s data is on this page."
          : "No marked values on this page. A total or an order could still depend on other shops, so try changing their data."}
      </p>
    );
  const strangers = shops.filter((s) => s !== viewer);
  return (
    <p className="row">
      <span>On this page:</span>
      {shops.map((s) => (
        <ShopName key={s} id={s} />
      ))}
      {strangers.length ? (
        <strong className="miss">{strangers.map((s) => shopById(s)?.short).join(" and ")} should not be here.</strong>
      ) : null}
    </p>
  );
}
export const shopsList = SHOPS;
