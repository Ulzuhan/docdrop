import type { MouseEvent } from "react";
import { TransferArt } from "./transfer-art";
import { useCopy } from "@/lib/i18n";
import { ArrowDownToLine, Plus, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePickers } from "@/lib/dropzone";
import { cx } from "@/lib/cx";

interface Props {
  onFiles: (files: File[]) => void;
  /** A file drag is over the window: the zone lights up and says what to do. */
  dragging: boolean;
  recoverable?: boolean;
  folders?: boolean;
  compact?: boolean;
}

/**
 * The drop zone. The whole panel opens the picker on click, the two buttons
 * are the explicit way in, and the window around it accepts drops too.
 */
export function Dropzone({ onFiles, dragging, recoverable, folders = true, compact = false }: Props) {
  const t = useCopy();
  const { fileInput, folderInput, openFiles, openFolder, onChange } = usePickers(onFiles);

  function onPanelClick(event: MouseEvent<HTMLDivElement>) {
    // A programmatic click on the hidden input bubbles up here: ignore it.
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    openFiles();
  }

  return (
    <div className={cx("dz", compact && "dz-compact")} data-active={dragging || undefined} onClick={onPanelClick}>
      <input
        ref={fileInput}
        type="file"
        multiple
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden
        onChange={onChange}
      />
      {folders && (
        <input
          ref={folderInput}
          type="file"
          multiple
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden
          onChange={onChange}
          {...({ webkitdirectory: "" } as Record<string, string>)}
        />
      )}

      <div className="dz-body">
        <TransferArt />
        <h2 className="dz-title">{t(dragging ? "release" : recoverable ? "recover" : "drop")}</h2>
        <p className="dz-sub">{t(recoverable ? "pickAgain" : "dropNote")}</p>
        <div className="dz-actions">
          <Button
            variant="primary"
            onClick={(event) => {
              event.stopPropagation();
              openFiles();
            }}
          >
            <Plus />{t("pick")}
          </Button>
          {folders && (
            <Button
              variant="outline"
              onClick={(event) => {
                event.stopPropagation();
                openFolder();
              }}
            >
              <FolderOpen />{t("folder")}
            </Button>
          )}
        </div>
        <p className="dz-fine">{t("paste")} <kbd>{/Mac|iPad|iPhone/.test(navigator.platform) ? "⌘" : "Ctrl"}</kbd> <kbd>V</kbd></p>
      </div>
    </div>
  );
}

/** Full-window overlay while a file is dragged across the page. */
export function DropOverlay({ show }: { show: boolean }) {
  const t = useCopy();
  if (!show) return null;
  return (
    <div className="drop-overlay" aria-hidden>
      <div className="drop-overlay-frame">
        <ArrowDownToLine />
        <span>
          {t("dropAny")}
        </span>
      </div>
    </div>
  );
}
