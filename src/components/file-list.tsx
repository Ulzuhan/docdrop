import { useState } from "react";
import { ArrowDownWideNarrow, Download, Files, Search, X } from "lucide-react";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { FileCard, displayName } from "./file-card";
import type { FileInfo } from "@/lib/api";
import { useCopy } from "@/lib/i18n";

interface Props {
  files: FileInfo[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
  now: number;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onClearSelection: () => void;
  onDeleted: (id: string) => void;
}

export function FileList({ files, loading, failed, retry, now, selected, onToggle, onClearSelection, onDeleted }: Props) {
  const t = useCopy();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("latest");
  const result = files.filter(file => !query.trim() || displayName(file).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => sort === "largest" ? b.size - a.size : sort === "expiresSoon" ?
      a.expiresAt - b.expiresAt : b.uploadedAt - a.uploadedAt);

  function downloadZip() {
    if (!selected.size) return;
    window.location.href = "/api/zip?ids=" + [...selected].join(",");
    onClearSelection();
  }

  return (
    <section className="dash-files" aria-label={t("recent")}>
      <div className="file-head">
        <h2>{t("recent")}</h2>
        {!loading && <span className="total num">{result.length}</span>}
        {!!files.length && <div className="file-filters">
          <label className="find-file">
            <Search aria-hidden />
            <input type="search" aria-label={t("search")} placeholder={t("search")} value={query}
              onChange={e => setQuery(e.target.value)} />
          </label>
          <label className="sort-files" title={t("sort")}>
            <ArrowDownWideNarrow aria-hidden />
            <select aria-label={t("sort")} value={sort} onChange={e => setSort(e.target.value)}>
              {(["latest","expiresSoon","largest"] as const).map(key => <option key={key} value={key}>{t(key)}</option>)}
            </select>
          </label>
        </div>}
      </div>
      {failed && <div role="alert" className="note" data-tone="danger">{t("loadFail")}
        <Button size="sm" onClick={retry}>{t("retry")}</Button></div>}
      {loading ? <Skeleton style={{height:148,borderRadius:16}} /> : !files.length && !failed ? (
        <div className="empty">
          <Files size={30} aria-hidden />
          <div><h3>{t("none")}</h3><p>{t("noneBody")}</p></div>
        </div>
      ) : files.length && !result.length ? (
        <div className="empty">{t("noMatch")}<Button onClick={() => setQuery("")}>{t("reset")}</Button></div>
      ) : result.length > 0 && (
        <div className="file-table">
          <div className="file-columns" aria-hidden="true">
            <span>{t("file")}</span><span>{t("expiry")}</span><span>{t("downloads")}</span><span>{t("actions")}</span>
          </div>
          <ul className="files">
            {result.map(file => <FileCard key={file.id} file={file} now={now} selected={selected.has(file.id)}
              onToggle={onToggle} onDeleted={onDeleted} />)}
          </ul>
        </div>
      )}
      {selected.size > 0 && (
        <div className="selbar" role="region" aria-label={t("selection")}>
          <strong>{t("selected",{n:selected.size})}</strong>
          <Button variant="primary" size="sm" onClick={downloadZip}>
            <Download />{t("zip")}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t("clear")} onClick={onClearSelection}><X /></Button>
        </div>
      )}
    </section>
  );
}
