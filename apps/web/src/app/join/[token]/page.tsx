import { redirect } from "next/navigation";
import { Join } from "@/cloud/client";
import { Frame } from "@/cloud/frame";
import { whoami } from "@/server/auth";
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await whoami())) redirect(`/sign-in?next=${encodeURIComponent(`/join/${token}`)}`);
  return (
    <Frame title="You were invited to a team">
      <Join token={token} />
    </Frame>
  );
}
