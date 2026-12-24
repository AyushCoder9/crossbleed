"use client";
import { useRef, useState } from "react";
import { useBench } from "@/bench/use-bench";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export function Evidence() {
  const b = useBench();
  const keys = useRef<{ publicKey: Uint8Array; secretKey: Uint8Array } | null>(null);
  const [text, setText] = useState("");
  const [signature, setSignature] = useState<Uint8Array | null>(null);
  const [ok, setOk] = useState<boolean | null>(null);
  const lib = () => import("@noble/post-quantum/ml-dsa.js");
  const make = async () => {
    const r = b.report ?? (await b.check());
    if (!r) return;
    const { ml_dsa65 } = await lib();
    keys.current ??= ml_dsa65.keygen();
    const pack = JSON.stringify(
      {
        tool: "crossbleed demo",
        made: new Date().toISOString(),
        app: "Till, five sample shops",
        database: `Postgres ${b.version}`,
        verdict: r.verdict.pass ? "no unapproved path between shops" : `${r.verdict.blocking.length} open paths`,
        open: r.verdict.blocking.map((f) => `${f.id} ${f.viewer} ${f.can} ${f.what} ${f.where}`),
        approved: r.verdict.all
          .filter((f) => f.state === "approved")
          .map((f) => `${f.what} ${f.where}: ${f.note?.reason}`),
        proven_closed: r.result.closed,
        requests: r.result.requests,
        not_tested: r.result.gaps.filter((g) => g.blocked).map((g) => `${g.viewer} ${g.where}: ${g.reason}`),
      },
      null,
      2,
    );
    setText(pack);
    setSignature(ml_dsa65.sign(new TextEncoder().encode(pack), keys.current!.secretKey));
    setOk(null);
  };
  const verify = async () => {
    const { ml_dsa65 } = await lib();
    setOk(ml_dsa65.verify(signature!, new TextEncoder().encode(text), keys.current!.publicKey));
  };
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify({
            pack: text,
            algorithm: "ML-DSA-65",
            signature: hex(signature!),
            publicKey: hex(keys.current!.publicKey),
          }),
        ],
        { type: "application/json" },
      ),
    );
    a.download = "crossbleed-evidence.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="station two">
      <div className="stack">
        <p>
          An auditor needs to know what was tested, when, and what was not. The pack is signed with ML-DSA-65, a
          standard made to resist quantum computers, because evidence has to stay checkable for years.
        </p>
        <div className="row">
          <button type="button" className="btn" disabled={Boolean(b.busy)} onClick={make}>
            {text ? "Make a new pack" : "Make a signed pack"}
          </button>
          {signature ? (
            <button type="button" className="btn ghost" onClick={save}>
              Download it
            </button>
          ) : null}
        </div>
        {signature ? (
          <>
            <p>Now change one letter in the pack and check it again.</p>
            <div className="row">
              <button type="button" className="btn ghost" onClick={verify}>
                Check the signature
              </button>
              <strong role="status" className={ok ? "good" : "miss"}>
                {ok === null ? "" : ok ? "Genuine. Nothing was changed." : "Altered. This is not what was signed."}
              </strong>
            </div>
            <div
              className={`seal ${ok === false ? "torn" : ""}`}
              aria-hidden="true"
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty("--a", `${((e.clientX - r.left) / r.width) * 360}deg`);
              }}
            />
            <p className="quiet mono" style={{ overflowWrap: "anywhere" }}>
              Signature, {signature.length.toLocaleString("en-IN")} bytes: {hex(signature.slice(0, 24))}…
            </p>
            <p className="quiet">The key was made in this tab and disappears with it.</p>
          </>
        ) : null}
      </div>
      {signature ? (
        <div className="stack">
          <label className="sr" htmlFor="pack">
            Evidence pack
          </label>
          <textarea
            id="pack"
            spellCheck={false}
            rows={22}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setOk(null);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
