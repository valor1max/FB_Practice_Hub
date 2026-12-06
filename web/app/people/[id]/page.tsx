// One person's profile. Visible to the person and to leads (the API enforces
// it); everyone else gets the API's "visible to the person and to leads".
import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchProfile } from "@/lib/api";
import { PageHead, LoadError } from "@/lib/ui";
import ProfileView from "../ProfileView";

export const dynamic = "force-dynamic";

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let profile;
  try {
    profile = await fetchProfile(id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.endsWith(": not found") || message.endsWith(": Bad Request")) notFound();
    return (
      <>
        <p className="crumb"><Link href="/people">← People</Link></p>
        <PageHead title="Person" blurb="One person across every module." />
        <LoadError message={message} />
      </>
    );
  }
  return (
    <>
      <p className="crumb"><Link href="/people">← People</Link></p>
      <ProfileView p={profile} />
    </>
  );
}
