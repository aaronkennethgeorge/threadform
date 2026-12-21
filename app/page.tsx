import { CommunityContributions } from "@/components/home/CommunityContributions";
import { FeaturedCreations } from "@/components/home/FeaturedCreations";
import { FinalCta } from "@/components/home/FinalCta";
import { Hero } from "@/components/home/Hero";
import { HowItWorks } from "@/components/home/HowItWorks";
import { Intro } from "@/components/home/Intro";
import { SketchToGarment } from "@/components/home/SketchToGarment";
import { TechnologyTeaser } from "@/components/home/TechnologyTeaser";
import { getBackendMeta, getGarments, getSketches } from "@/lib/api";

// Counts and the hero garment come from the live backend when connected.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [garments, sketches, meta] = await Promise.all([getGarments(), getSketches(), getBackendMeta()]);

  return (
    <>
      <Hero
        garment={garments[0]}
        sketchCount={sketches.length}
        conceptCount={garments.length}
        aiStatus={meta ? (meta.ai.live ? "live" : "mock") : null}
      />
      <Intro />
      <HowItWorks />
      <SketchToGarment />
      <FeaturedCreations />
      <CommunityContributions />
      <TechnologyTeaser />
      <FinalCta />
    </>
  );
}
