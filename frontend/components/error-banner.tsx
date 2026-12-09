import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface ErrorBannerProps {
  title?: string;
  message: string;
}

export function ErrorBanner({ title, message }: ErrorBannerProps) {
  const t = useTranslations("Common");
  return (
    <Alert variant="destructive" className="mb-6 rounded-md">
      <AlertCircle />
      <AlertTitle>{title ?? t("somethingWentWrong")}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
