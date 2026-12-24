import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignIn } from "@/cloud/client";
import { hasGitHub, whoami } from "@/server/auth";
import { cloudReady } from "@/server/db";
import { Header } from "@/ui/header";
import "@/app/demo/demo.css";

export const metadata: Metadata = { title: "Sign in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next = "/app" } = await searchParams;
  const safe = /^\/(app|join)(\/|$)/.test(next) ? next : "/app"; // never send anybody to another site
  const me = await whoami();
  if (me && !me.guest) redirect(safe);
  return (
    <>
      <Header />
      <main className="wrap bench">
        <div className="intro">
          <h1>Keep the history of every check.</h1>
          <div className="stack">
            <p>
              Your project’s runs, openings, access map and signed evidence. The checks themselves run in your own CI
              and work without an account.
            </p>
            {cloudReady ? (
              <SignIn github={hasGitHub} next={safe} guest={Boolean(me)} />
            ) : (
              <p>
                Accounts are not switched on for this server yet. The <a href="/demo">demo</a> needs no account.
              </p>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
