"use client";
import { BUGS, HANDLERS } from "@crossbleed/sample";
import { useState } from "react";
import { useBench } from "@/bench/use-bench";
import { Findings } from "./findings";

const ROUTE = "GET /receipts/:id";
const BROKEN = BUGS.find((b) => b.id === "receipt")!.code;
const FIXES = [
  {
    id: "role",
    title: "Let only owners open it",
    code: BROKEN.replace("const [receipt]", 'if (me.role !== "owner") fail(403);\nconst [receipt]'),
    after:
      "An owner is still a stranger in the next shop. The page now asks who you are, and never whose receipt it is.",
  },
  {
    id: "late",
    title: "Check the shop after loading",
    code: BROKEN.replace(
      "return receipt ?? fail(404);",
      "if (receipt?.shop_id !== me.shop_id) fail(404);\nreturn receipt;",
    ),
    after:
      "The check is there, but the query never loads shop_id. It compares nothing with something, so everybody is shut out, owners too.",
  },
  {
    id: "query",
    title: "Put the shop in the query",
    code: HANDLERS[ROUTE],
    after: "Strangers are shut out and owners still get in. Both had to be true.",
  },
];

/** A fix has to pass both ways: the stranger is shut out, and the owner still gets in. */
export function Fix() {
  const b = useBench();
  const [tried, setTried] = useState<(typeof FIXES)[number] | null>(null);
  const run = (code: string) => {
    b.setChange(ROUTE, code);
    b.check(code === HANDLERS[ROUTE] ? {} : { [ROUTE]: code });
  };
  return (
    <div className="station codelab">
      <fieldset className="bugs">
        <legend>Any shop can open any receipt. Pick a fix.</legend>
        {FIXES.map((f) => (
          <label key={f.id} className="pick">
            <input
              type="radio"
              name="fix"
              disabled={Boolean(b.busy)}
              checked={tried?.id === f.id}
              onChange={() => {
                setTried(f);
                run(f.code);
              }}
            />
            <span>{f.title}</span>
          </label>
        ))}
      </fieldset>
      <div className="editor">
        <div className="bar">
          <code>{ROUTE}</code>
        </div>
        <pre className="code">{tried?.code ?? BROKEN}</pre>
        <p className="quiet" role="status">
          {b.busy || (tried ? tried.after : "This is the code with the leak in it. The query never mentions the shop.")}
        </p>
        {tried && !b.busy ? <Findings /> : null}
      </div>
    </div>
  );
}
