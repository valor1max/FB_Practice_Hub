// "My page" — the developer's view from the design brief: growth path, the
// next cert worth doing, recognition, coaching and the build challenge.
// The API finds the roster row by the signed-in email (DEV_USER until OIDC).
import Link from "next/link";
import { fetchMyProfile, currentUserEmail } from "@/lib/api";
import { PageHead, LoadError, Empty } from "@/lib/ui";
import ProfileView from "../people/ProfileView";

export const dynamic = "force-dynamic";

export default async function MePage() {
  let profile;
  try {
    profile = await fetchMyProfile();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.endsWith(": not found")) {
      return (
        <>
          <PageHead title="My page" blurb="Your growth path, next cert, recognition and coaching." />
          <Empty>
            You&apos;re signed in as <code>{currentUserEmail()}</code>, which isn&apos;t on the roster.
            Add yourself on the <Link href="/people">People</Link> page with that email, or set
            <code> DEV_USER</code> in <code>web/.env.local</code> to a roster email (for example
            {" "}<code>hannah@footbridge.example</code>) to see the page as that person.
          </Empty>
        </>
      );
    }
    return (
      <>
        <PageHead title="My page" blurb="Your growth path, next cert, recognition and coaching." />
        <LoadError message={message} />
      </>
    );
  }
  return <ProfileView p={profile} />;
}
