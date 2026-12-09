const STORAGE_KEY = "active-upload-session-id";
export const UPLOAD_SESSION_STORAGE_EVENT = "upload-session-storage-changed";

const TERMINAL_STATUSES = new Set(["Completed", "Expired"]);

export function isResumableUploadSession(status: string): boolean {
  return !TERMINAL_STATUSES.has(status);
}

/** A processing step, shortened for the header button; `raw` is the backend's text as it came. */
export type ProcessingStepLabel =
  | { key: "grid" | "encode"; done: number; total: number }
  | {
      key:
        | "gridAny"
        | "encodeAny"
        | "audio"
        | "package"
        | "cambi"
        | "siti"
        | "subtitles"
        | "mediaInfo"
        | "thumbnail"
        | "vmaf"
        | "derive"
        | "hls"
        | "dash"
        | "processing";
    }
  | { key: "raw"; text: string };

/** What the header Upload button says while idle, as a message key and its values. */
export type UploadButtonLabel =
  | { key: "upload" | "resume" | "uploading" | "queued" }
  | { key: "processing"; step: ProcessingStepLabel; remainingSeconds: number | null };

/** Idle label for the header Upload button based on session status / step. */
export function uploadSessionButtonLabel(
  status: string | null,
  currentStep?: string | null,
  estimatedRemainingSeconds?: number | null,
): UploadButtonLabel {
  switch (status) {
    case "AwaitingUpload":
    case "Failed":
      return { key: "resume" };
    case "Uploading":
      return { key: "uploading" };
    case "Queued":
      return { key: "queued" };
    case "Processing":
      return {
        key: "processing",
        step: shortenProcessingStep(currentStep) ?? { key: "processing" },
        remainingSeconds:
          typeof estimatedRemainingSeconds === "number" && estimatedRemainingSeconds > 0
            ? estimatedRemainingSeconds
            : null,
      };
    default:
      return { key: "upload" };
  }
}

/** Reads the backend's step text, which stays English, into a short label of the frontend's own. */
function shortenProcessingStep(step: string | null | undefined): ProcessingStepLabel | null {
  if (!step) {
    return null;
  }

  const normalized = step.toLowerCase();
  const count = () => {
    const match = step.match(/\((\d+)\s*\/\s*(\d+)\)/);
    return match ? { done: Number(match[1]), total: Number(match[2]) } : null;
  };
  if (normalized.includes("encode grid")) {
    const progress = count();
    return progress ? { key: "grid", ...progress } : { key: "gridAny" };
  }
  if (normalized.startsWith("encoding audio")) {
    return { key: "audio" };
  }
  if (normalized.startsWith("encoding")) {
    const progress = count();
    return progress ? { key: "encode", ...progress } : { key: "encodeAny" };
  }
  // Before the HLS/DASH checks below: every packaging label names both formats.
  if (normalized.startsWith("packaging")) {
    return { key: "package" };
  }
  if (normalized.includes("cambi")) {
    return { key: "cambi" };
  }
  if (normalized.includes("si/ti") || normalized.includes("siti")) {
    return { key: "siti" };
  }
  if (normalized.includes("subtitle")) {
    return { key: "subtitles" };
  }
  if (normalized.includes("media info") || normalized.includes("reading media")) {
    return { key: "mediaInfo" };
  }
  if (normalized.includes("thumbnail")) {
    return { key: "thumbnail" };
  }
  if (normalized.includes("vmaf")) {
    return { key: "vmaf" };
  }
  if (normalized.includes("deriving") || normalized.includes("crossover")) {
    return { key: "derive" };
  }
  if (normalized.includes("hls")) {
    return { key: "hls" };
  }
  if (normalized.includes("dash")) {
    return { key: "dash" };
  }
  if (normalized.includes("starting")) {
    return { key: "processing" };
  }

  return { key: "raw", text: step.length > 18 ? `${step.slice(0, 16)}…` : step };
}

function notifyStorageChanged(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(UPLOAD_SESSION_STORAGE_EVENT));
}

export function getStoredUploadSessionId(): string | null {
  if (typeof sessionStorage === "undefined") {
    return null;
  }

  const value = sessionStorage.getItem(STORAGE_KEY)?.trim();
  return value ? value : null;
}

export function setStoredUploadSessionId(sessionId: string): void {
  if (typeof sessionStorage === "undefined") {
    return;
  }

  sessionStorage.setItem(STORAGE_KEY, sessionId);
  notifyStorageChanged();
}

export function clearStoredUploadSessionId(): void {
  if (typeof sessionStorage === "undefined") {
    return;
  }

  sessionStorage.removeItem(STORAGE_KEY);
  notifyStorageChanged();
}
