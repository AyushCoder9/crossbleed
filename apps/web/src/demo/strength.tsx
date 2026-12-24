"use client";
import { useBench } from "@/bench/use-bench";
import { Scroll } from "@/ui/scroll";
import { Valve } from "@/ui/valve";

export function Strength() {
  const b = useBench();
  const rows = b.strength;
  const good = rows?.filter((r) => r.noticed).length ?? 0;
  return (
    <div className="station">
      <p className="lede">
        Who checks the checker? This switches off the app’s safety rules one at a time, by adding <code>or true</code>{" "}
        to the query, and sees whether Crossbleed notices.
      </p>
      <div className="row">
        <button type="button" className="btn" disabled={Boolean(b.busy)} onClick={() => b.runStrength()}>
          {b.busy ? "Testing" : "Test the checker"}
        </button>
        <span className="quiet" role="status">
          {b.busy}
        </span>
      </div>
      {rows ? (
        <>
          <p className="bignum">
            <span className={good === rows.length ? "good" : "miss"}>{good}</span> of {rows.length} removed rules
            noticed
          </p>
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col">Rule switched off</th>
                  <th scope="col">Noticed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.route + r.weakened}>
                    <td>
                      <code>{r.route}</code>
                    </td>
                    <td>
                      <code>{r.rule}</code>
                    </td>
                    <td>
                      <span className={`row ${r.noticed ? "good" : "miss"}`} style={{ flexWrap: "nowrap" }}>
                        <Valve open={!r.noticed} size={20} />
                        {r.noticed ? `yes, by ${r.by}` : "no"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="quiet">
            This is a small app where every rule sits in a query. Real apps will score lower, and the report lists each
            rule that was missed.
          </p>
        </>
      ) : null}
    </div>
  );
}
