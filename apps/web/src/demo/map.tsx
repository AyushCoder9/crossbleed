"use client";
import type { Finding } from "@crossbleed/core";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBench } from "@/bench/use-bench";
import { shopById } from "@/lib/shops";
import { Scroll } from "@/ui/scroll";
import type { MapNode, MapThread, MapView } from "./map3d";
import { ShopName } from "./parts";

/** People on one sheet, pages on the next, data on the third. */
export function AccessMap({ findings }: { findings: Finding[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const view = useRef<MapView | null>(null);
  const small = useSyncExternalStore(
    () => () => {},
    () => matchMedia("(max-width: 720px)").matches,
    () => true, // the server sends the table, which needs no script
  );
  const [chosen, setFlat] = useState<boolean | null>(null);
  const flat = chosen ?? small;
  const [person, setPerson] = useState<string | null>(null);
  const people = useMemo(() => [...new Set(findings.map((f) => f.viewer))], [findings]);

  useEffect(() => {
    if (flat || !canvas.current || !labels.current) return;
    let gone = false;
    const nodes: MapNode[] = [
      ...[...new Set(findings.map((f) => f.viewer))].map((p) => ({ id: `p:${p}`, label: p, sheet: 0 as const })),
      ...[...new Set(findings.map((f) => f.where))].map((r) => ({ id: `r:${r}`, label: r, sheet: 1 as const })),
      ...[...new Set(findings.map((f) => f.what))].map((d) => ({ id: `d:${d}`, label: d, sheet: 2 as const })),
    ];
    const threads: MapThread[] = findings.map((f) => {
      const open = f.whose === "other company" || f.outsider;
      return {
        from: `p:${f.viewer}`,
        via: `r:${f.where}`,
        to: `d:${f.what}`,
        person: `p:${f.viewer}`,
        open,
        color: open ? (shopById(f.evidence?.victimCompany ?? 2)?.uv ?? "#FF3D94") : "#8f7dff",
      };
    });
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    import("./map3d")
      .then(({ createMap }) => {
        if (gone || !canvas.current || !labels.current) return;
        view.current = createMap(canvas.current, labels.current, nodes, threads, calm);
      })
      .catch(() => setFlat(true));
    return () => {
      gone = true;
      view.current?.dispose();
      view.current = null;
    };
  }, [findings, flat]);
  useEffect(() => view.current?.focus(person && `p:${person}`), [person]);

  const rows = findings.filter((f) => !person || f.viewer === person);
  return (
    <div className="stack">
      <div className="row">
        <fieldset>
          <legend className="sr">Person</legend>
          <div className="chips">
            {[null, ...people].map((p) => (
              <label key={p ?? "all"} className="chip">
                <input type="radio" name="person" checked={person === p} onChange={() => setPerson(p)} />
                <span>{p ?? "Everybody"}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" className="link" onClick={() => setFlat(!flat)}>
          {flat ? "Show the hologram" : "Show a table"}
        </button>
      </div>
      {flat ? (
        <Scroll>
          <table>
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Can</th>
                <th scope="col">Data</th>
                <th scope="col">Whose</th>
                <th scope="col">Page</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.viewer + f.whose + f.can + f.what + f.where}>
                  <td>{f.viewer}</td>
                  <td>{f.can}</td>
                  <td>
                    <code>{f.what}</code>
                  </td>
                  <td>{f.whose === "own company" ? "their own" : <span className="miss">another shop’s</span>}</td>
                  <td>
                    <code>{f.where}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : (
        <div className="holo uv">
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys turn the map */}
          <canvas
            ref={canvas}
            tabIndex={0}
            aria-label={`Access map with ${findings.length} threads. Arrow keys turn it. The table view lists the same facts.`}
          />
          <div ref={labels} className="tags" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
export function MapStation() {
  const b = useBench();
  const f = b.report?.result.findings;
  return (
    <div className="station">
      <p className="lede">
        Each thread is something a person at <ShopName id={1} /> can really reach, from your last check. Thin threads
        are their own data. Thick ones lead to somebody else’s, in the owner’s colour. Drag to turn it.
      </p>
      {f ? (
        <AccessMap findings={f} />
      ) : (
        <div className="row">
          <button type="button" className="btn" disabled={Boolean(b.busy)} onClick={() => b.check()}>
            {b.busy ? "Checking" : "Run a check to draw the map"}
          </button>
        </div>
      )}
    </div>
  );
}
