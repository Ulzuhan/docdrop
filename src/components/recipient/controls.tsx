import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { X } from "lucide-react";
import { useCopy } from "@/lib/i18n";

export function Action({ label, className = "", ...props }: ComponentProps<"button"> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={"icon " + className} {...props} />;
}

export function Modal({
  title,
  close,
  children,
  full = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  full?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useCopy();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={full ? "immersive" : "sheet"}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="sheet-in">
        <div className="modalbar">
          {full ? (
            <strong dir="auto" title={title}>
              {title}
            </strong>
          ) : (
            <h2>{title}</h2>
          )}
          <Action label={t("close")} onClick={close}>
            <X />
          </Action>
        </div>
        {children}
      </div>
    </dialog>
  );
}
