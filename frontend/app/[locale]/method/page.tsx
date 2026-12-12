import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { Figure } from "@/components/figure";
import { PageShell } from "@/components/page-shell";
import { Section } from "@/components/section";
import { SectionIndex } from "@/components/section-index";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { BrowserCapabilities } from "@/feature/method/browser-capabilities";
import { ReferenceList } from "@/feature/method/cite";
import { HullDiagram } from "@/feature/method/hull-diagram";
import { methodProseCs } from "@/feature/method/method-prose-cs";
import { methodProseEn } from "@/feature/method/method-prose-en";
import { METHOD_SECTIONS, type MethodSection } from "@/feature/method/method-sections";
import { Link } from "@/i18n/navigation";
import { bindWords } from "@/lib/typography";
import { VARIABLE_NETWORK_SCHEDULE } from "@/lib/benchmark/types";
import { getFormat, getLabels } from "@/lib/serverFormat";
import { loadCatalogue, perRequest } from "@/lib/serverCache";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MethodPage");
  return { title: t("title"), description: t("description") };
}

/**
 * The static ladder, mirroring `TranscodeProfile.Default` on the backend: Apple's HLS authoring
 * specification, one rung per resolution. Kept here so the page renders with an empty catalogue;
 * update it together with the backend default.
 */
const STATIC_LADDER = [
  { label: "1080p", resolution: "1920×1080", mbps: 7.8, digits: 2 },
  { label: "720p", resolution: "1280×720", mbps: 4.5, digits: 2 },
  { label: "540p", resolution: "960×540", mbps: 2, digits: 2 },
  { label: "432p", resolution: "768×432", mbps: 1.1, digits: 2 },
  { label: "360p", resolution: "640×360", mbps: 0.365, digits: 3 },
  { label: "234p", resolution: "416×234", mbps: 0.145, digits: 3 },
];

/** The shaped profiles; their purposes and the unshaped rate are `MethodPage.networks` messages. */
const NETWORKS = [
  { profile: "standard", rate: null, rtt: "—", loss: "—" },
  { profile: "fourG", rate: 20, rtt: "40 ms", loss: "1 %" },
  { profile: "threeG", rate: 2, rtt: "100 ms", loss: "5 %" },
] as const;

/** The ABR rules in the order the table lists them; their words are `MethodPage.rules` messages. */
const ABR_RULES = ["throughput", "buffer", "hybrid", "baseline"] as const;

/** Sections that link to the same section on a measured video's Results tab. */
const ON_VIDEO: Partial<Record<MethodSection, string>> = {
  content: "content",
  derivation: "ladder",
  quality: "vmaf",
};

/**
 * Running text, justified and hyphenated so every line of a paragraph has the same length. On a
 * phone's narrow column justification opens wide gaps between words, so there it stays ragged.
 */
function Prose({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-4 leading-7 hyphens-auto text-foreground/90 sm:text-justify">
      {children}
    </div>
  );
}

export default async function MethodPage() {
  const t = await getTranslations("MethodPage");
  const common = await getTranslations("Common");
  const locale = await getLocale();
  const fmt = await getFormat();
  const labels = await getLabels();

  // Links point at a real video, so "see it on a video" lands on measured data.
  const sample = await loadCatalogue()
    .then(({ videos }) => (videos.find((video) => video.status === "ready") ?? videos[0])?.routeId)
    .catch(() => perRequest(undefined));
  const onVideo = (section: MethodSection) => {
    const target = ON_VIDEO[section];
    return sample && target ? (
      <Link href={`/${sample}/results#${target}`} className="text-sm underline underline-offset-4">
        {t("onVideo")}
      </Link>
    ) : undefined;
  };

  const schedule = VARIABLE_NETWORK_SCHEDULE.map((phase) =>
    t("schedulePhase", { profile: labels.profile(phase.profile), seconds: phase.fromMs / 1000 }),
  ).join(", ");
  const prose = (locale === "cs" ? methodProseCs : methodProseEn)({ schedule });
  const sections = METHOD_SECTIONS.map((id) => ({ id, title: t(`section.${id}`) }));

  const figures: Partial<Record<MethodSection, ReactNode>> = {
    static: (
      <Figure title={t("staticLadder.title")} note={t("staticLadder.note")}>
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("rung")}</DataHead>
              <DataHead>{common("resolution")}</DataHead>
              <DataHead numeric>{common("bitrateMbps")}</DataHead>
            </tr>
          }
        >
          {STATIC_LADDER.map((rung) => (
            <DataRow key={rung.label}>
              <DataCell>{rung.label}</DataCell>
              <DataCell>{rung.resolution}</DataCell>
              <DataCell numeric last>
                {fmt.toFixed(rung.mbps, rung.digits)}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    ),
    derivation: (
      <Figure title={t("hull.title")} description={t("hull.description")}>
        <HullDiagram />
      </Figure>
    ),
    playback: (
      <Figure title={t("rules.title")}>
        <DataTable headers={[t("rules.rule"), t("rules.decision")]}>
          {ABR_RULES.map((rule) => (
            <DataRow key={rule}>
              <DataCell mono={false} className="font-medium whitespace-nowrap">
                {labels.abr(rule)}
              </DataCell>
              <DataCell mono={false} last>
                {t(`rules.how.${rule}`)}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    ),
    networks: (
      <Figure title={t("networks.title")}>
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{t("networks.profile")}</DataHead>
              <DataHead numeric>{t("networks.rate")}</DataHead>
              <DataHead numeric>{t("networks.rtt")}</DataHead>
              <DataHead numeric>{t("networks.loss")}</DataHead>
              <DataHead>{t("networks.purpose")}</DataHead>
            </tr>
          }
        >
          {NETWORKS.map((row) => (
            <DataRow key={row.profile}>
              <DataCell mono={false}>{labels.profile(row.profile)}</DataCell>
              <DataCell numeric>{row.rate ?? t("networks.unshaped")}</DataCell>
              <DataCell numeric>{row.rtt}</DataCell>
              <DataCell numeric>{row.loss}</DataCell>
              <DataCell mono={false} last>
                {t(`networks.purposeOf.${row.profile}`)}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    ),
    browser: <BrowserCapabilities />,
  };

  return (
    <PageShell title={t("title")} description={t("description")}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
        <SectionIndex sections={sections} />

        {/* One measure for the whole column, so headings, rules, tables and figures line up
            with the running text instead of reaching past it. */}
        <div className="max-w-prose">
          {METHOD_SECTIONS.map((id) =>
            id === "references" ? (
              <Section key={id} id={id} title={t("section.references")}>
                <ReferenceList />
              </Section>
            ) : (
              <Section key={id} id={id} title={t(`section.${id}`)} actions={onVideo(id)}>
                <Prose>{bindWords(prose[id], locale)}</Prose>
                {figures[id]}
              </Section>
            ),
          )}
        </div>
      </div>
    </PageShell>
  );
}
