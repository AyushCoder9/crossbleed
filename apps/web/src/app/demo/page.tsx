import type { Metadata } from "next";
import { Demo } from "@/demo/demo";
import { Header } from "@/ui/header";
import "./demo.css";

export const metadata: Metadata = {
  title: "Demo",
  description:
    "Break a sample app and see whether Crossbleed catches the leak. A real database and the real engine run inside your browser.",
};
export default function DemoPage() {
  return (
    <>
      <Header />
      <main>
        <Demo />
      </main>
    </>
  );
}
