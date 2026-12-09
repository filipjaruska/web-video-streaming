"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { useActionAuth } from "@/components/action-auth-provider";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/hooks/useFormat";
import { useRouter } from "@/i18n/navigation";
import { getPublicApiUrl } from "@/lib/env";
import {
  clearStoredUploadSessionId,
  getStoredUploadSessionId,
  isResumableUploadSession,
  setStoredUploadSessionId,
  UPLOAD_SESSION_STORAGE_EVENT,
  uploadSessionButtonLabel,
  type ProcessingStepLabel,
  type UploadButtonLabel,
} from "@/lib/uploadSessionStorage";
import { createUploadSession, getUploadSession } from "@/lib/videoApi";
import { useEtaCountdown } from "@/hooks/useEtaCountdown";

export function UploadSessionLauncher() {
  const t = useTranslations("UploadButton");
  const tp = useTranslations("Pipeline");
  const fmt = useFormat();
  const router = useRouter();
  const { requireAuth } = useActionAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [isNavigating, startNavigation] = useTransition();
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState<string | null>(null);
  const [estimatedRemainingSeconds, setEstimatedRemainingSeconds] = useState<number | null>(null);

  const clearActiveSession = useCallback(() => {
    clearStoredUploadSessionId();
    setSessionStatus(null);
    setCurrentStep(null);
    setEstimatedRemainingSeconds(null);
  }, []);

  const refreshStoredSession = useCallback(async () => {
    const storedSessionId = getStoredUploadSessionId();
    if (!storedSessionId) {
      setSessionStatus(null);
      setCurrentStep(null);
      setEstimatedRemainingSeconds(null);
      return;
    }

    try {
      const existing = await getUploadSession(getPublicApiUrl(), storedSessionId);
      if (!isResumableUploadSession(existing.session.status)) {
        clearActiveSession();
        return;
      }

      setSessionStatus(existing.session.status);
      setCurrentStep(existing.session.currentStep ?? null);
      setEstimatedRemainingSeconds(existing.session.estimatedRemainingSeconds ?? null);
    } catch {
      clearActiveSession();
    }
  }, [clearActiveSession]);

  useEffect(() => {
    void refreshStoredSession();

    function onVisible() {
      if (document.visibilityState === "visible") {
        void refreshStoredSession();
      }
    }

    function onStorageChanged() {
      void refreshStoredSession();
    }

    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(UPLOAD_SESSION_STORAGE_EVENT, onStorageChanged);

    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(UPLOAD_SESSION_STORAGE_EVENT, onStorageChanged);
    };
  }, [refreshStoredSession]);

  useEffect(() => {
    if (!sessionStatus || !isResumableUploadSession(sessionStatus)) {
      return;
    }

    // Poll faster while processing so step labels stay fresh.
    const intervalMs = sessionStatus === "Processing" ? 2000 : 5000;
    const timer = window.setInterval(() => {
      void refreshStoredSession();
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [sessionStatus, refreshStoredSession]);

  async function handleCreateSession() {
    try {
      const allowed = await requireAuth();
      if (!allowed) {
        return;
      }

      setIsLoading(true);
      const apiUrl = getPublicApiUrl();
      // The header outlives the navigation, so the label follows the transition: it shows
      // "Opening…" until the upload page has rendered, then clears.
      const open = (url: string) => startNavigation(() => router.push(url));

      const storedSessionId = getStoredUploadSessionId();
      if (storedSessionId) {
        try {
          const existing = await getUploadSession(apiUrl, storedSessionId);
          if (isResumableUploadSession(existing.session.status)) {
            setSessionStatus(existing.session.status);
            setCurrentStep(existing.session.currentStep ?? null);
            setEstimatedRemainingSeconds(existing.session.estimatedRemainingSeconds ?? null);
            open(existing.redirectUrl);
            return;
          }

          clearActiveSession();
        } catch {
          clearActiveSession();
        }
      }

      const session = await createUploadSession(apiUrl);
      setStoredUploadSessionId(session.sessionId);
      setSessionStatus(session.session.status);
      setCurrentStep(session.session.currentStep ?? null);
      setEstimatedRemainingSeconds(session.session.estimatedRemainingSeconds ?? null);
      open(session.redirectUrl);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoading(false);
    }
  }

  const remainingSeconds = useEtaCountdown(
    estimatedRemainingSeconds,
    sessionStatus === "Processing",
  );

  // Technical names read the same in every language; the others are the pipeline's step names.
  const stepText = (step: ProcessingStepLabel) => {
    switch (step.key) {
      case "grid":
        return `Grid ${step.done}/${step.total}`;
      case "encode":
        return `${tp("step.encode")} ${step.done}/${step.total}`;
      case "raw":
        return step.text;
      case "gridAny":
        return "Encode grid";
      case "cambi":
      case "vmaf":
      case "hls":
      case "dash":
        return step.key.toUpperCase();
      case "siti":
        return "SI/TI";
      case "encodeAny":
        return tp("step.encode");
      case "audio":
      case "subtitles":
      case "mediaInfo":
      case "thumbnail":
      case "derive":
        return tp(`step.${step.key}`);
      default:
        return t(`step.${step.key}`);
    }
  };
  const labelText = (label: UploadButtonLabel) => {
    if (label.key !== "processing") {
      return t(label.key);
    }
    const step = stepText(label.step);
    return label.remainingSeconds === null
      ? step
      : `${step} · ${fmt.durationShort(label.remainingSeconds)}`;
  };

  return (
    <Button type="button" onClick={handleCreateSession} disabled={isLoading || isNavigating}>
      {isLoading || isNavigating
        ? t("opening")
        : labelText(uploadSessionButtonLabel(sessionStatus, currentStep, remainingSeconds))}
    </Button>
  );
}
