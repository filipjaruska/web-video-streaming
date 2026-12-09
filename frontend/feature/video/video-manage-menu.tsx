"use client";

import { useState } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useActionAuth } from "@/components/action-auth-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { refreshData, refreshDataAndOpen } from "@/lib/cacheActions";
import { getPublicApiUrl } from "@/lib/env";
import { errorText } from "@/lib/errorText";
import { deleteVideo, updateVideo, videoTitle, type VideoListItem } from "@/lib/videoApi";

type Open = "edit" | "delete" | null;

/** Rename, describe or delete a video. Both go through the same password gate as every mutation. */
export function VideoManageMenu({ video }: { video: VideoListItem }) {
  const t = useTranslations("ManageVideo");
  const common = useTranslations("Common");
  const { requireAuth } = useActionAuth();
  const locale = useLocale();
  const [open, setOpen] = useState<Open>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = videoTitle(video, common("untitled"));

  async function show(dialog: Open) {
    if (!(await requireAuth())) {
      return;
    }
    setTitle(video.title ?? "");
    setDescription(video.description ?? "");
    setError(null);
    setOpen(dialog);
  }

  // `then` expires the server's caches and re-renders from them in one step; refreshing or
  // navigating first would render the cached copy from before the change.
  async function run(action: () => Promise<void>, then: () => Promise<void>) {
    if (!(await requireAuth())) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await action();
      setOpen(null);
      await then();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(
      () =>
        updateVideo(getPublicApiUrl(), video.routeId, {
          title: title.trim() || null,
          description: description.trim() || null,
        }).then(() => undefined),
      refreshData,
    );

  const remove = () =>
    run(
      () => deleteVideo(getPublicApiUrl(), video.routeId),
      () => refreshDataAndOpen("/", locale),
    );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <MoreHorizontal />
            {t("manage")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void show("edit")}>
            <Pencil />
            {t("edit")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void show("delete")}>
            <Trash2 />
            {t("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={open === "edit"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("editTitle")}</DialogTitle>
            <DialogDescription>{t("editDescription")}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="video-title">{common("title")}</Label>
              <Input
                id="video-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={200}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="video-description">{common("description")}</Label>
              <Textarea
                id="video-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={4000}
                rows={4}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(null)}>
                {common("cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? common("saving") : common("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "delete"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle", { title: label })}</DialogTitle>
            <DialogDescription>{t("deleteDescription")}</DialogDescription>
          </DialogHeader>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              {common("cancel")}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? t("deleting") : t("confirmDelete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
