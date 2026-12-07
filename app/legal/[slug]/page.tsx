import { notFound } from "next/navigation";
import { Disclaimer } from "@/components/ui";

const PAGES: Record<string, { title: string; body: string[] }> = {
  rules: {
    title: "Community rules",
    body: [
      "PNG Alert is a place to share useful community information. Reports about crime, tribal conflict, political violence and incidents involving named people are allowed. These subjects are not automatically excluded.",
      "Reports are published automatically when submitted. They are community reports, not verified facts, and may be incomplete, disputed or mistaken. Readers should consider the source and context and check important information with the relevant authorities.",
      "Be clear and factual. Say what happened, where and when, and distinguish what you personally witnessed from what someone else told you. When describing an allegation, identify it as an allegation rather than presenting it as proven.",
      "Names or identifying details may be relevant to a report, but do not publish private information that is unrelated or unnecessary. Avoid exposing home addresses, private contact details, medical information or details that could put someone at risk.",
      "Do not use PNG Alert to threaten people, encourage violence, target or harass individuals or communities, impersonate others, deliberately spread information you know is false, or publish spam.",
      "Photos are optional. Only upload images you have a right to share and consider the safety and privacy of people shown. Original image files are uploaded without re-encoding, so embedded information such as location or camera details may remain. Uploaded photos are stored privately and are not displayed in the public report feed.",
      "Do not treat PNG Alert as an emergency service. If someone is in immediate danger, contact the relevant emergency services or authorities directly.",
      "By submitting a report, you understand that its text is published automatically and may be viewed, copied or shared by others. PNG Alert labels community submissions as community reports but cannot independently verify every submission before it appears.",
    ],
  },
  privacy: {
    title: "Privacy notice",
    body: [
      "We collect the minimum needed to operate the service: your email address and password (handled by our authentication provider), and the reports, links and responses you submit.",
      "Your account email address and authentication details are not shown publicly. However, any names, contact details or other personal information you choose to include in a report may be visible in the published report.",
      "Reports are published automatically when submitted and may be visible to the public. They are labelled as community reports and are not independently verified before publication.",
      "If you attach a photo, the original image file is uploaded without re-encoding. Embedded metadata, which may include location, date, time or camera details, can remain in the file. Uploaded report photos are stored in private storage and are not displayed in the public report feed.",
      "This notice is a plain-language summary for the pilot and has not had legal review.",
    ],
  },
  terms: {
    title: "Terms and safety disclaimer",
    body: [
      "PNG Alert is a community information service. It is not an emergency authority and does not issue evacuation orders, official warnings or emergency instructions.",
      "Information may be incomplete, out of date or wrong. Labels show how an item was sourced and checked; they are not a guarantee. Check with the responsible authority before relying on any item.",
      "'Official source' means the item links to the authority's own publication. 'Officially confirmed' means the authority explicitly confirmed it.",
      "Linked sources belong to their publishers. PNG Alert shows short summaries with a link to the original and does not imply any endorsement or partnership.",
      "These terms are a pilot summary and have not had legal review.",
    ],
  },
};

export function generateStaticParams() { return Object.keys(PAGES).map((slug) => ({ slug })); }

export default async function Legal({ params }: { params: Promise<{ slug: string }> }) {
  const page = PAGES[(await params).slug];
  if (!page) notFound();
  return (<><h1>{page.title}</h1>{page.body.map((p, i) => <p key={i}>{p}</p>)}<Disclaimer /></>);
}
