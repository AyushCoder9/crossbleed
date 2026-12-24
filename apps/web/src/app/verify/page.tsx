import type { Metadata } from "next";
import { Verify } from "@/cloud/client";
import { Header } from "@/ui/header";
import "@/app/demo/demo.css";
export const metadata: Metadata = { title: "Check evidence" };
export default function Page() {
  return (
    <>
      <Header />
      <main className="wrap bench">
        <div className="intro">
          <h1>Is this evidence genuine?</h1>
          <div className="stack">
            <p>Choose the file somebody sent you. The check runs in your browser and the file is not uploaded.</p>
            <Verify />
          </div>
        </div>
      </main>
    </>
  );
}
