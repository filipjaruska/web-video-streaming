import type { ReactNode } from "react";

import { Link } from "@/i18n/navigation";

/**
 * How the tags inside rich messages render, shared so every component passes the same ones:
 * `t.rich("key", { ...values, ...RICH })`. Defined once here, outside any component, so React sees
 * the same functions on every render.
 */
export const RICH = {
  /** A figure, in the tabular monospace the tables use. */
  num: (chunks: ReactNode) => <span className="font-mono tabular">{chunks}</span>,
  /** A command-line option or an identifier. */
  code: (chunks: ReactNode) => <code className="font-mono text-xs">{chunks}</code>,
  strong: (chunks: ReactNode) => <strong className="font-medium">{chunks}</strong>,
  em: (chunks: ReactNode) => <em>{chunks}</em>,
  /** A key word picked out from muted text in the page's own colour. */
  highlight: (chunks: ReactNode) => <strong className="text-foreground">{chunks}</strong>,
};

/** A `<link>` tag that points at a page of the app, in the page's language. */
export function richLink(href: string) {
  return function RichLink(chunks: ReactNode) {
    return (
      <Link href={href} className="underline underline-offset-4">
        {chunks}
      </Link>
    );
  };
}
