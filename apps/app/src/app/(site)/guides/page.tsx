import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { DraftCover, ManualCover } from "@/components/home/manual-cover";
import { GUIDES, IN_THE_WORKS } from "@workspace/shared";

export const metadata: Metadata = {
  title: "Guides",
  description:
    "Long reads that take RC planes, helicopters and cars apart, plus practical guides to flying in South Florida.",
};

export default function GuidesPage() {
  return (
    <>
      <PageHeader
        title="Guides from the bench."
        lead="We take the machines apart so you can see how they work, then put them back together with real numbers. No listicles, no affiliate links."
      />
      {/* The same manual covers as the home, with each guide's summary, three to a row and lined
          up with the page's header. */}
      <section aria-label="Guides" className="mx-auto max-w-7xl overflow-x-clip px-5 pb-24 sm:px-6">
        <ul className="flex flex-wrap gap-8 [&>li]:w-full md:[&>li]:w-[calc((100%-2rem)/2)] lg:[&>li]:w-[calc((100%-4rem)/3)]">
          {GUIDES.map((guide, index) => (
            <li key={guide.href}>
              <ManualCover no={index + 1} heading="h2" {...guide} />
            </li>
          ))}
          <li>
            <DraftCover titles={IN_THE_WORKS} />
          </li>
        </ul>
      </section>
    </>
  );
}
