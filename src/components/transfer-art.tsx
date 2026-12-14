import { useId } from "react";

/** A line drawing built in layers so the panel background shows through the glass. */
export function TransferArt() {
  const id = useId();
  const paint = (name: string) => "url(#" + id + name + ")";
  return (
    <svg className="transfer-art" viewBox="-340 -86 680 172" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={id+"fade"}>
          <stop stopColor="currentColor" stopOpacity="0"/>
          <stop offset=".64" stopColor="currentColor" stopOpacity=".44"/>
          <stop offset="1" stopColor="currentColor"/>
        </linearGradient>
        <linearGradient id={id+"back"} x2=".15" y2="1">
          <stop stopColor="#ffc382"/><stop offset=".08" stopColor="#f89235"/>
          <stop offset=".5" stopColor="#98340a"/><stop offset="1" stopColor="#441908"/>
        </linearGradient>
        <linearGradient id={id+"sheet"} x2="0" y2="1">
          <stop stopColor="#fff8e6"/><stop offset="1" stopColor="#ffa345"/>
        </linearGradient>
        <linearGradient id={id+"glass"} x1=".24" y1="0" x2=".61" y2="1">
          <stop stopColor="#ffbf62" stopOpacity=".93"/><stop offset=".26" stopColor="#ff952a" stopOpacity=".95"/>
          <stop offset=".67" stopColor="#ef650d"/><stop offset="1" stopColor="#c64003"/>
        </linearGradient>
        <linearGradient id={id+"rim"} x2=".28" y2="1">
          <stop stopColor="#fff8dd"/><stop offset=".35" stopColor="#ffbb62"/><stop offset="1" stopColor="#ff7b13"/>
        </linearGradient>
        <radialGradient id={id+"pool"}>
          <stop stopColor="#ff7814" stopOpacity=".53"/><stop offset="1" stopColor="#ff7300" stopOpacity="0"/>
        </radialGradient>
        <g id={id+"trace"}>
          <path d="M-340 -37H-193L-156 0H-40M-332 -4H-245L-226 15H-140L-105 50H-39M-303 38H-178L-143 3H-118M-277 -58H-160L-120 -18H-44M-171 64H-139L-98 23H-53" stroke={paint("fade")} strokeWidth=".85"/>
          <path d="M-262 -37h35m52 55h13m29-49 13 13h15m-100 56h27l11-11" stroke="currentColor" strokeWidth="1.3"/>
          {[[ -156,0],[-226,15],[-178,38],[-120,-18],[-139,64]].map(([x,y])=>
            <g key={x}><circle cx={x} cy={y} r="8" fill={paint("pool")}/><circle cx={x} cy={y} r="2.4" fill="currentColor"/></g>)}
          <path d="M-267 54h8m-4-4v8M-201-16h6m-3-3v6M-96-54h7m-3.5-3.5v7" stroke="currentColor" opacity=".65"/>
        </g>
        <path id={id+"face"} d="M-74 -13Q-76 -24 -65 -24H66Q77 -24 75 -13L65 45Q64 55 53 55H-53Q-64 55 -65 45Z"/>
      </defs>
      <use href={"#"+id+"trace"}/><use href={"#"+id+"trace"} transform="scale(-1 1)"/>
      <ellipse cy="53" rx="131" ry="28" fill={paint("pool")}/>
      <ellipse cy="0" rx="140" ry="89" fill={paint("pool")} opacity=".6"/>
      <g className="packet">
        <path d="M-64 38V-43Q-64-54-53-54H-15Q-10-54-6-49L3-40H53Q64-40 64-29V38Z" fill={paint("back")} stroke="#ffc070" strokeWidth="2"/>
        <g className="sheets">
          <rect x="-46" y="-50" width="86" height="85" rx="7" transform="rotate(-12)" fill="#ffbf70" stroke="#ffe1a6" />
          <rect x="-33" y="-59" width="80" height="94" rx="7" transform="rotate(11)" fill={paint("sheet")} stroke="#fff" />
          <rect x="-49" y="-42" width="95" height="78" rx="7" transform="rotate(-5)" fill={paint("sheet")} stroke="#fff8df"/>
          <path d="M-37-31l51-4m-50 11 69-6" stroke="#eeac69" strokeWidth="2" strokeLinecap="round"/>
        </g>
        <use href={"#"+id+"face"} y="4" fill="#b43700" stroke="#ff7a16"/>
        <use href={"#"+id+"face"} fill={paint("glass")} stroke={paint("rim")} strokeWidth="2"/>
        <path d="M-71-18Q-32-28 63-20Q-11-17-64 36Z" fill="#fff" opacity=".12"/>
        <path d="M-57 52H51" stroke="#ffbb63" opacity=".65"/>
        <path d="M0 32V0M-14 14 0 0 14 14" stroke="#fff9eb" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
    </svg>
  );
}
