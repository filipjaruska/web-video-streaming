import { createNavigation } from "next-intl/navigation";

import { routing } from "./routing";

/** Next's Link, router and pathname, aware of the locale prefix: use these, not next/link. */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
