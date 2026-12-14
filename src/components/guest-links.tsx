import { useCopy } from "@/lib/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { Hourglass, Inbox, Loader, Trash2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { LinkBox } from "@/components/link-box";
import { CopyLinkButton, absoluteUrl } from "@/components/link-actions";
import { ttlOptions } from "@/components/upload-options";
import { createGuestLink, fetchGuestLinks, revokeGuestLink, type GuestLink } from "@/lib/api";
import { formatRemaining } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useNow } from "@/lib/use-now";

/**
 * Guest links: mint an upload link for someone without an account, see which
 * are alive, revoke the ones that should not be.
 */
export function GuestLinksButton() {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" aria-label={t("receive")} onClick={() => setOpen(true)}>
        <Inbox aria-hidden />
        <span className="receive-full">{t("receive")}</span>
        <span className="receive-short">{t("receiveShort")}</span>
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("guestLinks")}
        description={t("guestDesc")}
      >
        <GuestLinksPanel />
      </Dialog>
    </>
  );
}

/** Mounts with the dialog, so its state and clock start fresh on every open. */
function GuestLinksPanel() {
  const t = useCopy();
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("");
  const [ttl, setTtl] = useState(24);
  const [fresh, setFresh] = useState<string | null>(null);
  const now = useNow();

  useEffect(() => {
    let cancelled = false;
    fetchGuestLinks().then((list) => {
      if (cancelled) return;
      if (list) setLinks(list);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreating(true);
    const result = await createGuestLink({ ttlHours: ttl, label: label.trim() });
    setCreating(false);
    if (!result.ok) {
      toast.error(t("guestFailed"));
      return;
    }
    setLabel("");
    setLinks((prev) => [result.link, ...prev]);
    setFresh(result.link.token);
    // Handed over right away: creating a link and then hunting for its copy
    // button is the whole flow, so the copy happens here.
    try {
      await navigator.clipboard.writeText(absoluteUrl(`/guest/${result.link.token}`));
      toast.success(t("guestCopied"));
    } catch {
      toast.success(t("guestCreated"));
    }
  }

  async function revoke(link: GuestLink) {
    if (await revokeGuestLink(link.token)) {
      setLinks((prev) => prev.filter((l) => l.token !== link.token));
      toast.success(t("revoked"), link.label || undefined);
    } else {
      toast.error(t("revokeFailed"));
    }
  }

  return (
    <>
      <form onSubmit={create} className="gl-form">
        <div>
          <label className="label" htmlFor="guest-label">
            {t("forWhom")} <span className="faint">{t("optional")}</span>
          </label>
          <input
            id="guest-label"
            className="input"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={t("example")}
            maxLength={40}
            autoComplete="off"
          />
        </div>
        <Segmented id="guest-ttl" label={t("expire")} icon={<Hourglass aria-hidden />} options={ttlOptions()} value={ttl} onChange={setTtl} />
        <Button type="submit" variant="primary" block disabled={creating}>
          {creating ? <Loader className="spin" /> : <UserPlus />}
          {t("create")}
        </Button>
      </form>

      <div className="gl-list">
        <p className="card-title">{t("active")}</p>
        {loading ? (
          <Skeleton style={{ height: 56 }} />
        ) : links.length === 0 ? (
          <p className="gl-empty">{t("noGuests")}</p>
        ) : (
          <ul className="gl-items">
            {links.map((link) => (
              <li key={link.token} className="gl-item" data-fresh={fresh === link.token || undefined}>
                <div className="gl-item-row">
                  <div className="gl-item-main">
                    <p className="gl-item-name truncate">{link.label || t("unnamed")}</p>
                    <p className="gl-item-sub num">
                      {t("expiresIn",{time:formatRemaining(link.expiresAt, now)})}
                      {link.uploadCount > 0 && ` · ${t("uploaded")+" · "+link.uploadCount}`}
                    </p>
                  </div>
                  <CopyLinkButton path={`/guest/${link.token}`} size="icon-sm" />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="btn-danger-hover"
                    aria-label={t("revoke")+" "+(link.label || t("unnamed"))}
                    title={t("revoke")}
                    onClick={() => revoke(link)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {fresh === link.token && <LinkBox path={`/guest/${link.token}`} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
