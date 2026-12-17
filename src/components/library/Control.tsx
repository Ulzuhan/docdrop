import { useLayoutEffect, useRef, useId, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Check,
  Search,
  Inbox,
  ArrowUpRight,
  ChevronDown,
  FolderOpen,
  FileUp,
  SlidersHorizontal,
  Clock3,
  LockKeyhole,
  LockKeyholeOpen,
} from "lucide-react";

import { useLocale } from "@/navigation/locale";

import { Uplink } from "./Art";
import { useT } from "./copy";
import { type Params, timeLeft, H } from "./data";

type B = ButtonHTMLAttributes<HTMLButtonElement>;
export function IconButton({ label, className = "", children, ...p }: B & { label: string }) {
  return (
    <button type="button" className={"icon " + className} aria-label={label} title={label} {...p}>
      {children}
    </button>
  );
}
export function Dialog({
  label,
  className = "",
  onClose,
  children,
}: {
  label: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = el.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={el}
      className={"dd-dialog " + className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === el.current) onClose();
      }}
    >
      <div className="dialog-in">{children}</div>
    </dialog>
  );
}
export function PanelTitle({ text, close, pre }: { text: string; close: () => void; pre?: ReactNode }) {
  const t = useT();
  return (
    <div className="panel-title">
      {pre}
      <h2>{text}</h2>
      <IconButton label={t("close")} data-dismiss onClick={close}>
        <X />
      </IconButton>
    </div>
  );
}
export function Popup({
  label,
  trigger,
  children,
  btn = "",
  align = "right",
  style = "",
  marker,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  btn?: string;
  style?: string;
  align?: "left" | "right";
  marker?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const root = panel.current!,
      b = button.current!;
    const locate = () => {
      const r = b.getBoundingClientRect(),
        w = root.offsetWidth,
        h = root.offsetHeight;
      const gap = 8,
        y = innerHeight - r.bottom >= h + gap || r.top < h + gap ? r.bottom + gap : r.top - h - gap;
      root.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px";
      root.style.left =
        Math.max(8, Math.min(align === "left" ? r.left : r.right - w, innerWidth - w - 8)) + "px";
    };
    function away(e: Event) {
      const target = e.target as Node;
      if (b.contains(target) || root.contains(target)) return;
      setOpen(false);
    }
    function hotkeys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        b.focus({ preventScroll: true });
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const opts = [...root.querySelectorAll<HTMLElement>("button:not(:disabled),a")];
        const curr = opts.indexOf(document.activeElement as HTMLElement);
        opts[(curr + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length]?.focus();
      }
    }
    locate();
    root
      .querySelector<HTMLElement>('button[aria-pressed="true"],button:not(:disabled),a')
      ?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away, true);
    window.addEventListener("resize", locate);
    window.addEventListener("scroll", locate, true);
    document.addEventListener("keydown", hotkeys);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusin", away, true);
      document.removeEventListener("keydown", hotkeys);
      window.removeEventListener("resize", locate);
      window.removeEventListener("scroll", locate, true);
    };
  }, [align, open]);
  return (
    <>
      <button
        className={btn}
        title={label}
        ref={button}
        data-menu={marker}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            className={"popup " + style}
            id={id}
            ref={panel}
            role="group"
            aria-label={label}
            onClick={(e) => {
              if ((e.target as Element).closest("button,a")) {
                button.current?.focus({ preventScroll: true });
                setOpen(false);
              }
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
export function Searchbox({ query, setQuery }: { query: string; setQuery: (q: string) => void }) {
  const t = useT();

  return (
    <div
      className="search"
      onClick={(e) => {
        if (!(e.target as Element).closest("button,input")) e.currentTarget.querySelector("input")?.focus();
      }}
    >
      <Search />
      <input
        type="search"
        autoComplete="off"
        aria-label={t("search")}
        placeholder={t("search")}
        value={query}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (query) setQuery("");
            else e.currentTarget.blur();
          }
        }}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query ? (
        <IconButton
          label={t("clearSearch")}
          onClick={(e) => {
            setQuery("");
            e.currentTarget.parentElement?.querySelector("input")?.focus();
          }}
        >
          <X />
        </IconButton>
      ) : (
        <kbd>/</kbd>
      )}
    </div>
  );
}
export function Dropzone({
  files,
  folder,
  request,
  maxSize,
  options,
  settings,
}: {
  files: () => void;
  folder: () => void;
  maxSize: string;
  request: () => void;
  options: Params;
  settings: () => void;
}) {
  const t = useT(),
    { lang } = useLocale();
  return (
    <section className="drop" aria-label={t("upload")}>
      <div className="lines" aria-hidden="true" />
      <Uplink />
      <div className="drop-label">
        <h2>{t("drop")}</h2>
        <span>{t("dropHint", { size: maxSize })}</span>
        <button className="drop-settings" title={t("options")} onClick={settings}>
          <span className="visually-hidden">{t("options")} </span>
          {options.encrypted ? <LockKeyhole /> : <LockKeyholeOpen />}
          {t(options.encrypted ? "encrypted" : "plain")}
          <i /> <Clock3 />
          <span>{timeLeft(H * options.ttl, lang)}</span>
          {options.limit > 0 && (
            <>
              <i />
              {options.limit}×
            </>
          )}
          <SlidersHorizontal />
        </button>
      </div>
      <div className="drop-buttons">
        <div className="split">
          <button type="button" data-choose onClick={files}>
            <FileUp />
            <span className="wide-label">{t("choose")}</span>
            <span className="small-label">{t("browse")}</span>
          </button>
          <Popup label={t("addMore")} marker="add" trigger={<ChevronDown />}>
            <button onClick={files}>
              <FileUp />
              {t("choose")}
            </button>
            <button onClick={folder}>
              <FolderOpen />
              {t("folder")}
            </button>
            <hr />
            <button onClick={request} data-request-menu>
              <Inbox />
              {t("request")}
            </button>
          </Popup>
        </div>
        <button className="request-link" data-request onClick={request}>
          <span className="wide-label">{t("request")}</span>
          <span className="small-label">{t("requestShort")}</span>
          <ArrowUpRight />
        </button>
      </div>
    </section>
  );
}
export function Pick<V extends string | number>({
  label,
  entries,
  value,
  change,
}: {
  label: string;
  entries: readonly (readonly [V, ReactNode])[];
  value: V;
  change: (v: V) => void;
}) {
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      <div>
        {entries.map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            data-pick={id}
            onClick={() => change(id)}
          >
            {id === value && <Check />}
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
