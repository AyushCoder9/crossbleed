"use client";
import { useCallback, useEffect, useState } from "react";
import type { PageView } from "@/bench/protocol";
import { useBench } from "@/bench/use-bench";
import { SHOPS, shopById } from "@/lib/shops";
import { ShopShape } from "@/ui/shape";
import { useLamp } from "@/ui/theme";
import { movedCells, Sheet, ShopName, Whose } from "./parts";

const PAGES = [
  ["Receipts", "GET", "/receipts"],
  ["One receipt", "GET", "/receipts/:id"],
  ["Card on a receipt", "GET", "/receipts/:id/card"],
  ["Customers", "GET", "/customers"],
  ["Summary", "GET", "/summary"],
  ["Best sellers", "GET", "/best-sellers"],
  ["Dashboard", "GET", "/dashboard"],
  ["Team", "GET", "/team"],
  ["My profile", "GET", "/me"],
  ["Products", "GET", "/products"],
  ["Edit a note", "PATCH", "/receipts/:id"],
  ["Add a receipt", "POST", "/receipts"],
  ["Delete a receipt", "DELETE", "/receipts/:id"],
] as const;
const ROLES = [
  ["owner", "Owner"],
  ["staff", "Staff"],
  ["former", "Former staff"],
] as const;

export function Look() {
  const b = useBench();
  const lit = useLamp();
  const { shop, role, page, target } = b.seat;
  const sit = (x: Partial<typeof b.seat>) => b.setSeat({ ...b.seat, ...x });
  const [view, setView] = useState<PageView | null>(null);
  const [after, setAfter] = useState<PageView | null>(null);
  const [error, setError] = useState("");
  const [name, method, pattern] = PAGES[page];
  const person = role === "visitor" ? "visitor" : `${role}-${shop}`;
  const viewer = role === "visitor" ? 0 : shop;
  const id = (target - 1) * 3 + 1;
  const path = pattern.replace(":id", String(id));
  const { ask, changes, ready } = { ask: b.ask, changes: b.changes, ready: b.phase === "ready" };

  const load = useCallback(
    async (swapped: boolean) => {
      const body =
        method === "PATCH"
          ? { note: "changed by a visitor" }
          : method === "POST"
            ? { customer_id: id, amount: 4200, note: "added in the demo" }
            : undefined;
      return ask("view", { changes, person, method, path, body, swapped });
    },
    [ask, changes, person, method, path, id],
  );

  useEffect(() => {
    if (!ready) return;
    let old = false;
    setAfter(null);
    setError("");
    load(false).then(
      (v) => !old && setView(v),
      (e: Error) => !old && setError(e.message),
    );
    return () => {
      old = true;
    };
  }, [load, ready]);

  const moved = view && after ? movedCells(view, after) : undefined;
  const near =
    view && method === "GET"
      ? view.handed.filter((h) => h.companies.some((c) => c !== viewer && !view.marks.some((m) => m.company === c)))
      : [];
  return (
    <div className="station">
      <div className="pickers">
        <fieldset>
          <legend>You are signed in at</legend>
          <div className="chips">
            {SHOPS.map((s) => (
              <label key={s.id} className="chip">
                <input
                  type="radio"
                  name="shop"
                  checked={shop === s.id && role !== "visitor"}
                  onChange={() => sit({ shop: s.id, role: role === "visitor" ? "staff" : role })}
                />
                <span>
                  <ShopShape id={s.id} />
                  {s.short}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>as</legend>
          <div className="chips">
            {[...ROLES, ["visitor", "Signed out"] as const].map(([r, label]) => (
              <label key={r} className="chip">
                <input type="radio" name="role" checked={role === r} onChange={() => sit({ role: r })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="browser">
        <div className="bar">
          <label className="sr" htmlFor="page">
            Page
          </label>
          <select id="page" value={page} onChange={(e) => sit({ page: Number(e.target.value) })}>
            {PAGES.map(([label, m, p], i) => (
              <option key={label} value={i}>
                {label} ({m} {p})
              </option>
            ))}
          </select>
          {pattern.includes(":id") || method === "POST" ? (
            <>
              <label className="sr" htmlFor="whose">
                Whose record
              </label>
              <select id="whose" value={target} onChange={(e) => sit({ target: Number(e.target.value) })}>
                {SHOPS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {method === "POST" ? "customer" : "receipt"} {(s.id - 1) * 3 + 1},{" "}
                    {s.id === viewer ? "yours" : `${s.short}’s`}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <code className="address">
            {method} {path}
          </code>
        </div>
        {error ? <p className="miss pad">{error}</p> : null}
        {view ? (
          <div className={after ? "pair" : "single"}>
            <Sheet title={after ? "Before" : name} view={view} moved={moved} lampOn={lit} />
            {after ? (
              <Sheet title="After everybody else’s data changed" view={after} moved={moved} lampOn={lit} />
            ) : null}
          </div>
        ) : (
          <p className="pad quiet">Opening the page</p>
        )}
      </div>
      {view ? (
        <>
          <Whose view={view} viewer={viewer} />
          {method === "GET" ? (
            <div className="row">
              <button
                type="button"
                className="btn ghost"
                onClick={() => (after ? setAfter(null) : load(true).then(setAfter, (e: Error) => setError(e.message)))}
              >
                {after ? "Put their data back" : "Change everybody else’s data"}
              </button>
              {moved ? (
                <p>
                  {moved.size ? (
                    <strong className="miss">Your page moved, so it was using other shops’ data.</strong>
                  ) : (
                    "Your page stayed exactly the same, as it should."
                  )}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="ledger">
              <h3>What the database recorded</h3>
              {view.changed.length ? (
                view.changed.map((c) => (
                  <p key={c.key + c.op}>
                    <code>
                      {c.op.toLowerCase()} {c.table} {c.key}
                    </code>
                    , owned by {c.company ? <ShopName id={c.company} /> : "nobody"}.{" "}
                    {c.company !== viewer ? (
                      <strong className="miss">
                        {view.status >= 400
                          ? `The app replied ${view.status} and saved it anyway.`
                          : "That is not your record."}
                      </strong>
                    ) : (
                      "That is your own record."
                    )}
                  </p>
                ))
              ) : (
                <p>Nothing. The app replied {view.status} and no row changed.</p>
              )}
              <p className="quiet">Each try is undone afterwards, so you can repeat it.</p>
            </div>
          )}
          <details className="handed">
            <summary>
              What the database handed to the app ({view.handed.length} {view.handed.length === 1 ? "query" : "queries"}
              )
            </summary>
            {view.handed.map((h) => (
              <p key={h.sql}>
                <code>{h.sql}</code>
                <br />
                <span className="quiet">
                  {h.rows} {h.rows === 1 ? "row" : "rows"}
                </span>{" "}
                {h.companies.map((c) => (
                  <ShopName key={c} id={c} />
                ))}
              </p>
            ))}
            {near.length ? (
              <p className="miss">
                Near miss: the app was handed data of{" "}
                {[...new Set(near.flatMap((h) => h.companies))]
                  .filter((c) => c !== viewer)
                  .map((c) => shopById(c)?.short)
                  .join(", ")}{" "}
                and hid it. One small change would show it.
              </p>
            ) : null}
          </details>
        </>
      ) : null}
    </div>
  );
}
