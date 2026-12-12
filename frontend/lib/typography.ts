import { Children, cloneElement, Fragment, isValidElement, type ReactNode } from "react";

import type { AppLocale } from "@/i18n/routing";

const NBSP = " ";

/** Units and symbols that must not start a line apart from the number before them. */
const UNIT = /(\d)\s+(%|×|ms\b|s\b|kB\b|MB\b|kb\/s|Mb\/s|p\b|fps\b)/g;

/**
 * Czech typography keeps a one-letter preposition or conjunction (a, i, k, o, s, u, v, z) on the
 * line of the word after it. The lookbehind lets two of them in a row both be bound.
 */
const ONE_LETTER = /(?<=^|[\s(„])([AaIiKkOoSsUuVvZz])\s+/g;

/** Binds with non-breaking spaces what must not be split across lines in this language. */
export function bindText(text: string, locale: AppLocale): string {
  const units = text.replace(UNIT, `$1${NBSP}$2`);
  return locale === "cs" ? units.replace(ONE_LETTER, `$1${NBSP}`) : units;
}

/**
 * `bindText` over every string in a tree of running text, through plain elements and fragments.
 * Components such as citations are left as they are.
 */
export function bindWords(node: ReactNode, locale: AppLocale): ReactNode {
  return Children.map(node, (child) => {
    if (typeof child === "string") {
      return bindText(child, locale);
    }
    if (
      isValidElement<{ children?: ReactNode }>(child) &&
      (typeof child.type === "string" || child.type === Fragment) &&
      child.props.children != null
    ) {
      return cloneElement(child, undefined, bindWords(child.props.children, locale));
    }
    return child;
  });
}
