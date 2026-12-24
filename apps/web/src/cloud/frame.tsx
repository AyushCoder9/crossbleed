import "@/app/demo/demo.css";
import { notFound, redirect } from "next/navigation";
import { Refuse } from "@/server/api";
import { cloudReady, hasGitHub, whoami } from "@/server/auth-ready";
import { Header } from "@/ui/header";
import { Account } from "./client";

export async function Frame({
  title,
  back,
  children,
}: {
  title: string;
  back?: { href: string; label: string };
  children: React.ReactNode;
}) {
  const me = await whoami();
  return (
    <>
      <Header />
      <main className="wrap bench">
        <div className="cloudhead">
          <div>
            {back ? <a href={back.href}>{back.label}</a> : null}
            <h1>{title}</h1>
          </div>
          {me ? (
            <Account name={me.name} guest={me.guest} github={hasGitHub} />
          ) : (
            <a className="btn ghost small" href="/sign-in">
              Sign in
            </a>
          )}
        </div>
        {children}
      </main>
    </>
  );
}
/** Turns an API refusal into the right page. */
export async function need<T>(work: Promise<T>, from: string): Promise<T> {
  if (!cloudReady) redirect("/sign-in");
  try {
    return await work;
  } catch (e) {
    if (e instanceof Refuse && e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(from)}`);
    if (e instanceof Refuse) notFound();
    throw e;
  }
}
export const when = (d: Date | string | null) =>
  d
    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(
        new Date(d),
      )
    : "";
