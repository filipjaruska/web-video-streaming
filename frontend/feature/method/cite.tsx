import { useLocale, useTranslations } from "next-intl";

import { REFERENCES, referenceNumber, type ReferenceId } from "@/lib/references";

/** "[4, 7]": numbered citations, ascending, each linking to its entry in the reference list. */
export function Cite({ ids }: { ids: ReferenceId[] }) {
  const ordered = ids.toSorted((a, b) => referenceNumber(a) - referenceNumber(b));
  return (
    <span className="whitespace-nowrap text-muted-foreground tabular">
      [
      {ordered.map((id, index) => (
        <span key={id}>
          {index > 0 && ", "}
          <a href={`#ref-${id}`} className="hover:text-foreground hover:underline">
            {referenceNumber(id)}
          </a>
        </span>
      ))}
      ]
    </span>
  );
}

/** The numbered list the citations point at, in the order of first citation. */
export function ReferenceList() {
  const t = useTranslations("MethodPage");
  const locale = useLocale();
  return (
    <ol className="space-y-3 text-sm leading-relaxed">
      {REFERENCES.map((reference, index) => (
        <li
          key={reference.id}
          id={`ref-${reference.id}`}
          className="grid scroll-mt-24 grid-cols-[2.5rem_minmax(0,1fr)] rounded-sm target:bg-muted"
        >
          <span className="text-muted-foreground tabular">[{index + 1}]</span>
          <span className="text-muted-foreground">
            {locale === "cs" ? reference.textCs : reference.text}
            {reference.href && (
              <>
                {" "}
                {t("availableFrom")}{" "}
                <a
                  href={reference.href}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all underline underline-offset-4 hover:text-foreground"
                >
                  {reference.href.replace(/^https:\/\/doi\.org\//, "doi:")}
                </a>
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
