import Link from "next/link";
import { currentViewer } from "@/lib/auth";
import { isConfigured, serverEnv } from "@/lib/env";
import { Disclaimer, Flash, NotConfigured } from "@/components/ui";
import ReportForm from "@/components/report-form";

export const metadata = { title: "Report a disruption" };
export const dynamic = "force-dynamic";

export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (!isConfigured()) return <><h1>Report a disruption</h1><NotConfigured /></>;
  const viewer = await currentViewer();
  const needsLogin = !viewer && !serverEnv().allowAnonymousReports;
  return (
    <>
      <h1>Report a disruption</h1>
      <Disclaimer />
      <Flash error={sp.error} ok={sp.ok} />
      {needsLogin ? <p className="card"><Link href="/login?next=/report">Log in or create an account</Link> to submit a report. Accounts help stop spam and let one person confirm a report only once. Your email is never shown publicly.</p> : <ReportForm />}
    </>
  );
}
