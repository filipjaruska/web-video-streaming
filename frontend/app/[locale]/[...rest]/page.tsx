import { notFound } from "next/navigation";

/** Any deeper path nothing else matches gets the localised 404 page of its language. */
export default function CatchAll() {
  notFound();
}
