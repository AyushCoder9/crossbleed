"use client";
import { passkeyClient } from "@better-auth/passkey/client";
import { anonymousClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

const auth = createAuthClient({ plugins: [anonymousClient(), passkeyClient()] });
async function send(path: string, method: string, body?: unknown) {
  const r = await fetch(`/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error ?? `The server answered ${r.status}`);
  return out;
}
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SignIn({ github, next, guest }: { github: boolean; next: string; guest: boolean }) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (how: () => Promise<{ error?: { message?: string } | null } | undefined>) => {
    setBusy(true);
    setProblem("");
    const r = await how().catch((e) => ({ error: { message: words(e) } }));
    if (r?.error) {
      setProblem(r.error.message ?? "That did not work. Please try again.");
      return setBusy(false);
    }
    location.href = next;
  };
  return (
    <div className="stack">
      <div className="row">
        {github ? (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => go(() => auth.signIn.social({ provider: "github", callbackURL: next }))}
          >
            Continue with GitHub
          </button>
        ) : null}
        <button
          type="button"
          className={`btn ${github ? "ghost" : ""}`}
          disabled={busy}
          onClick={() => (guest ? (location.href = next) : go(() => auth.signIn.anonymous()))}
        >
          {guest ? "Carry on as a guest" : "Start as a guest"}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => go(() => auth.signIn.passkey())}>
          Use my passkey
        </button>
      </div>
      <p className="quiet">
        A guest account lives in this browser. Add a passkey {github ? "or continue with GitHub " : ""}later, and your
        teams come with you.
      </p>
      {problem ? (
        <p className="miss" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
export function Account({ name, guest, github }: { name: string; guest: boolean; github: boolean }) {
  const [said, setSaid] = useState("");
  return (
    <div className="row">
      <span className="quiet">{guest ? "Guest account" : name}</span>
      {guest && github ? (
        <button
          type="button"
          className="link"
          onClick={() => auth.signIn.social({ provider: "github", callbackURL: "/app" })}
        >
          Continue with GitHub
        </button>
      ) : null}
      <button
        type="button"
        className="link"
        onClick={async () => {
          const r = await auth.passkey.addPasskey({ name: "Crossbleed" });
          setSaid(
            r?.error
              ? (r.error.message ?? "The passkey was not saved.")
              : "Passkey saved. You can sign in with it from now on.",
          );
        }}
      >
        Add a passkey
      </button>
      <button
        type="button"
        className="link"
        onClick={async () => {
          await auth.signOut();
          location.href = "/";
        }}
      >
        Sign out
      </button>
      <span role="status">{said}</span>
    </div>
  );
}

/** One field and one button. */
export function AskFor({
  label,
  button,
  path,
  field,
  extra = {},
  then,
}: {
  label: string;
  button: string;
  path: string;
  field: string;
  extra?: object;
  then?: string;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState("");
  const id = `ask-${field}-${path.replace(/\W/g, "")}`;
  return (
    <form
      className="approve"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setProblem("");
        try {
          const r = await send(path, "POST", { ...extra, [field]: new FormData(form).get(field) });
          form.reset();
          if (then) router.push(`${then}${r.id}`);
          else router.refresh();
        } catch (x) {
          setProblem(words(x));
        }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input id={id} name={field} required maxLength={80} autoComplete="off" />
        <button type="submit" className="btn ghost">
          {button}
        </button>
      </div>
      {problem ? (
        <p className="miss" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}
export function Act({
  children,
  path,
  method = "POST",
  body,
  confirm,
  then,
  className = "btn ghost small",
}: {
  children: React.ReactNode;
  path: string;
  method?: string;
  body?: unknown;
  confirm?: string;
  then?: string;
  className?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"" | "sure" | "busy">("");
  const [problem, setProblem] = useState("");
  const run = async () => {
    if (confirm && state !== "sure") return setState("sure");
    setState("busy");
    setProblem("");
    try {
      await send(path, method, body);
      if (then) router.push(then);
      else router.refresh();
    } catch (x) {
      setProblem(words(x));
    }
    setState("");
  };
  return (
    <span className="row">
      {state === "sure" ? <span>{confirm}</span> : null}
      <button type="button" className={className} disabled={state === "busy"} onClick={run}>
        {state === "sure" ? "Yes, do it" : children}
      </button>
      {state === "sure" ? (
        <button type="button" className="link" onClick={() => setState("")}>
          Keep it
        </button>
      ) : null}
      {problem ? (
        <span className="miss" role="alert">
          {problem}
        </span>
      ) : null}
    </span>
  );
}
export function Invite({ team }: { team: string }) {
  const [role, setRole] = useState("member");
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState("");
  return (
    <div className="approve">
      <label htmlFor="role">Invite somebody as</label>
      <div className="row">
        <select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="member">member: sees and adds projects</option>
          <option value="reviewer">reviewer: can also sign evidence</option>
          <option value="auditor">auditor: reads only</option>
        </select>
        <button
          type="button"
          className="btn ghost"
          onClick={() =>
            send(`/orgs/${team}/invites`, "POST", { role }).then(
              (r) => setLink(r.link),
              (e) => setProblem(words(e)),
            )
          }
        >
          Make a link
        </button>
      </div>
      {link ? (
        <p>
          Send them this link. It works once, for 7 days: <code style={{ overflowWrap: "anywhere" }}>{link}</code>
        </p>
      ) : null}
      {problem ? (
        <p className="miss" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
export function Join({ token }: { token: string }) {
  const [problem, setProblem] = useState("");
  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() =>
            send("/invites/accept", "POST", { token }).then(
              () => {
                location.href = "/app";
              },
              (e) => setProblem(words(e)),
            )
          }
        >
          Join the team
        </button>
      </div>
      {problem ? (
        <p className="miss" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function Verify() {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const check = async () => {
    try {
      const file = JSON.parse(text) as { pack: string; signature: string; publicKey: string };
      const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
      const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
      const ours = (await fetch("/api/v1/evidence/key").then((r) => r.json())) as { publicKey?: string };
      if (!ml_dsa65.verify(bytes(file.signature), new TextEncoder().encode(file.pack), bytes(file.publicKey)))
        return setSaid({ ok: false, text: "Altered. This is not what was signed." });
      setSaid(
        ours.publicKey === file.publicKey
          ? { ok: true, text: "Genuine. Signed by this Crossbleed server, and nothing was changed." }
          : {
              ok: false,
              text: "The signature fits, but it was not made by this server. A pack from the demo looks like this.",
            },
      );
    } catch {
      setSaid({ ok: false, text: "That is not an evidence file. Open the file you downloaded and paste all of it." });
    }
  };
  return (
    <div className="stack">
      <label htmlFor="file">
        <strong>Evidence file</strong>
      </label>
      <input
        id="pick"
        type="file"
        accept="application/json"
        aria-label="Choose an evidence file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            setText(await f.text());
            setSaid(null);
          }
        }}
      />
      <textarea
        id="file"
        rows={10}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setSaid(null);
        }}
      />
      <div className="row">
        <button type="button" className="btn" disabled={!text.trim()} onClick={check}>
          Check the signature
        </button>
        <strong role="status" className={said?.ok ? "good" : "miss"}>
          {said?.text}
        </strong>
      </div>
    </div>
  );
}

export function Download({ path, name, children }: { path: string; name: string; children: React.ReactNode }) {
  const [problem, setProblem] = useState("");
  const run = async () => {
    const r = await fetch(`/api/v1${path}`, { method: "POST" });
    if (!r.ok) return setProblem("The download did not start. Please try again.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <span className="row">
      <button type="button" className="btn ghost small" onClick={run}>
        {children}
      </button>
      {problem ? (
        <span className="miss" role="alert">
          {problem}
        </span>
      ) : null}
    </span>
  );
}
