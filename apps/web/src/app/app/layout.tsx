// Everything here depends on who is asking, so nothing may be prepared at build time.
export const dynamic = "force-dynamic";
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
