import {
  File,
  FileLock2,
  KeyRound,
  FileText,
  Image as Photo,
  Film,
  AudioLines,
  Archive,
  Play,
  Hourglass,
  Download,
  FileSpreadsheet,
} from "lucide-react";
import { useId, useState } from "react";
import { previewKind } from "@/lib/preview";
import { fileKind } from "@/lib/file-kind";
import { nameOf, forPreview, usedUp, type Item, type Kind } from "./data";
import { useT } from "./copy";

export const icons = {
  image: Photo,
  document: FileText,
  video: Film,
  audio: AudioLines,
  archive: Archive,
  other: File,
} satisfies Record<Kind, typeof Photo>;

// Two stacked translucent panes and a floating folded sheet. All geometry is local.
export function Uplink() {
  return (
    <svg aria-hidden="true" viewBox="0 0 238 178" className="uplink" fill="none">
      <defs>
        <linearGradient id="baseEdge" x1="0" y1=".3" x2="1" y2=".3">
          <stop stopColor="#fa752a" />
          <stop offset=".2" stopColor="#873410" />
          <stop offset=".46" stopColor="#ff933e" />
          <stop offset=".54" stopColor="#ffd39a" />
          <stop offset=".66" stopColor="#c85718" />
          <stop offset="1" stopColor="#ff9d3e" />
        </linearGradient>
        <linearGradient id="baseFace" x1=".2" y1="0" x2=".5" y2="1">
          <stop stopColor="#ff8a28" stopOpacity=".1" />
          <stop offset=".74" stopColor="#ff8c26" stopOpacity=".5" />
          <stop offset="1" stopColor="#ffad3e" stopOpacity=".63" />
        </linearGradient>
        <linearGradient id="glass" x1="0" y1="1" x2=".6" y2=".1">
          <stop stopColor="#ad3c0b" stopOpacity=".55" />
          <stop offset=".62" stopColor="#ff7819" stopOpacity=".82" />
          <stop offset="1" stopColor="#ffd577" />
        </linearGradient>
        <linearGradient id="bright" x2=".6" y2="1">
          <stop stopColor="#fffde8" />
          <stop offset=".35" stopColor="#ffeabc" />
          <stop offset="1" stopColor="#ffac41" />
        </linearGradient>
        <linearGradient id="arrow" x2="0" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#ffecb2" />
        </linearGradient>
        <radialGradient id="bloom">
          <stop stopColor="#ffd064" stopOpacity=".95" />
          <stop offset="1" stopColor="#ff7024" stopOpacity="0" />
        </radialGradient>
        <path
          id="plane"
          d="M43 116Q36 112 43 108L108 76Q116 72 124 76L191 108Q199 112 191 116L125 150Q117 154 109 150Z"
        />
        <path
          id="slab"
          d="M39.5 112Q40 114 43 116L109 150Q117 154 125 150L191 116Q195 114 195 112V117Q195 120 191 122L125 156Q117 160 109 156L43 122Q39 120 39.5 117Z"
        />
        <g id="plate">
          <use href="#slab" fill="url(#baseEdge)" fillOpacity=".65" stroke="#ffae56" strokeWidth=".65" />
          <use href="#plane" fill="url(#baseFace)" stroke="url(#bright)" strokeWidth="1.3" />
          <use
            href="#plane"
            transform="translate(117 112) scale(.84) translate(-117 -112)"
            stroke="#ffe2ad"
            strokeOpacity=".66"
            strokeWidth=".8"
          />
          <path d="M52 117L109 146Q117 150 124 146L181 117" stroke="#ffc876" strokeWidth=".6" />
        </g>
      </defs>
      <g stroke="currentColor" strokeWidth=".85" strokeOpacity=".55" strokeDasharray="2 4">
        <path d="M39 112V58M67 101V38M167 110V32M195 112V58M54 83L9 59M181 86L229 61M61 132L17 155M178 132L222 155" />
      </g>
      <ellipse cx="118" cy="130" rx="113" ry="47" fill="url(#bloom)" opacity=".48" />
      <use href="#plate" transform="translate(0 6)" opacity=".55" />
      <use href="#plate" transform="translate(0 -8)" />
      <use
        href="#plane"
        fill="url(#glass)"
        stroke="url(#bright)"
        strokeWidth="1.1"
        transform="translate(117 100)scale(.68 .68)translate(-117 -112)"
      />
      <ellipse cx="117" cy="102" rx="71" ry="25" fill="url(#bloom)" />
      <g className="float">
        <path
          d="M86 36L92 33L134 15L153 31V91Q153 98 147 100L90 122L84 119Z"
          fill="#ff8b1f"
          stroke="#ffbe67"
          strokeWidth="1.2"
        />
        <path
          d="M90 33L130 15.8L150 32V89Q150 95 144 97L91 119Q83 122 83 114V42Q83 36 90 33Z"
          fill="url(#glass)"
          stroke="url(#bright)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path d="M130 16V34Q130 40 136 38L150 32Z" fill="url(#bright)" stroke="#fff3ce" strokeWidth=".9" />
        <path d="M89 105V43Q89 41 92 40L122 27" stroke="#ffdc90" strokeOpacity=".6" strokeWidth=".9" />
        <path
          d="M117 91V54M101 76L117 54L133 63"
          stroke="#e16d1d"
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity=".6"
        />
        <path
          d="M115 89V52M99 74L115 52L131 61"
          stroke="url(#arrow)"
          strokeWidth="7.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path stroke="#ffda89" strokeWidth="1.8" strokeLinecap="round" d="M130 151L139 146M144 144L148 142" />
      {[
        [39, 72],
        [66, 51],
        [167, 54],
        [195, 80],
        [50, 98],
        [179, 100],
      ].map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={1.7}
          fill="currentColor"
          className="spark"
          style={{ animationDelay: -i * 0.6 + "s" }}
        />
      ))}
    </svg>
  );
}
export function ArchiveArt() {
  const uid = "zip" + useId().replace(/[^a-z0-9]/gi, "");
  return (
    <svg className="archive-art" viewBox="0 0 170 125" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={uid} x2=".2" y2="1">
          <stop stopColor="#ffe6ab" />
          <stop offset="1" stopColor="#ed9c38" />
        </linearGradient>
      </defs>
      <path
        fill="#ca7629"
        d="M14 98V27Q14 16 26 16H63L77 28H137Q150 28 150 38V98Q150 109 139 109H26Q14 109 14 98Z"
      />
      <rect x="22" y="35" width="120" height="62" rx="7" fill="#fff6ec" transform="rotate(-6 22 35)" />
      <rect x="24" y="32" width="120" height="62" rx="7" fill="#fff1ce" transform="rotate(3 24 32)" />
      <path
        fill={"url(#" + uid + ")"}
        stroke="#ffde93"
        d="M12 55Q10 44 21 44H146Q157 44 156 55L149 102Q147 110 138 110H29Q20 110 19 103Z"
      />
      <path d="M108 44H128L123 110H104Z" fill="#d78935" />
      {Array.from({ length: 11 }, (_, i) => (
        <path
          key={i}
          d={"M" + (108 - i * 0.4 + (i % 2) * 10) + " " + (47 + i * 6) + "h9"}
          stroke="#6a431f"
          strokeWidth="3"
        />
      ))}
      <path d="M108 44L124 44L124 61Q116 69 108 61Z" fill="#6a431f" />
      <rect x="113" y="53" width="6" height="17" rx="3" stroke="#fff4d6" strokeWidth="3" />
    </svg>
  );
}
export function Wave({ seed = 0 }: { seed?: number }) {
  return (
    <svg viewBox="0 0 320 106" className="wave" aria-hidden="true" preserveAspectRatio="none">
      {Array.from({ length: 80 }, (_, i) => {
        const part = (i + seed * 9) % 23;
        const h = Math.max(
          3,
          (50 + 45 * Math.sin(part * 4)) *
            (0.26 + 0.74 * Math.pow(Math.sin((i + seed * 2) / 7), 2)) *
            Math.pow(Math.sin((i * Math.PI) / 80), 0.58),
        );
        return <rect x={i * 4} width="2.3" y={53 - h / 2} height={h} rx="1.15" fill="currentColor" key={i} />;
      })}
    </svg>
  );
}

export function Thumbnail({
  item: x,
  closed = false,
  tiny = false,
}: {
  item: Item;
  closed?: boolean;
  tiny?: boolean;
}) {
  const t = useT();
  const candidate = forPreview(x);
  const [failed, setFailed] = useState("");
  const photo =
    !closed &&
    candidate &&
    candidate.size <= 4 * 1024 * 1024 &&
    previewKind(candidate, false) === "photo" &&
    failed !== x.id;
  const Icon = icons[x.kind];
  const kind = fileKind(x.info?.mimeType || "", x.name);
  const art = closed
    ? "inactive"
    : x.locked
      ? "locked"
      : x.kind === "archive"
        ? "zip"
        : x.kind === "video"
          ? "reel"
          : x.kind === "audio"
            ? "soundscape"
            : x.kind === "document"
              ? kind === "sheet"
                ? "sheet"
                : "text"
              : x.kind;
  const seed = Array.from(x.name).reduce((n, c) => (n + c.charCodeAt(0)) % 20, 0);
  return (
    <span className={"thumb " + art + (tiny ? " tiny" : "")} aria-hidden="true">
      {closed ? (
        <span className="large-icon">{usedUp(x) ? <Download /> : <Hourglass />}</span>
      ) : x.locked ? (
        <span className="large-icon">
          <FileLock2 />
          <KeyRound />
        </span>
      ) : photo ? (
        <img
          className="cover"
          alt=""
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onError={() => setFailed(x.id)}
          src={"/api/download/" + x.id + "?inline=1"}
        />
      ) : art === "reel" ? (
        <>
          <Film className="film-strip" />
          <span className="videoPlay">
            <Play fill="currentColor" />
          </span>
        </>
      ) : art === "soundscape" ? (
        <Wave seed={seed} />
      ) : art === "zip" ? (
        <ArchiveArt />
      ) : art === "text" ? (
        <span className="note-art">
          <FileText />
          {nameOf(x, t).split(".")[0].slice(0, 28)}
          <i />
          <i />
          <i />
          <i />
        </span>
      ) : art === "sheet" ? (
        <span className="sheet-art">
          <FileSpreadsheet />
          {[22, 35, 23, 40, 36, 54, 62, 38].map((v, i) => (
            <i key={i} style={{ height: v + "%" }} />
          ))}
        </span>
      ) : (
        <span className="large-icon">
          <Icon />
        </span>
      )}
    </span>
  );
}
