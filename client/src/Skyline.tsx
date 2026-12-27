// Original skyline silhouettes, one per World Tour venue. Three depth layers: sky glow, far blocks, landmarks.
import type { ReactNode } from 'react';

const wheel = (cx: number, cy: number, r: number) => (
  <g fill="none" stroke="currentColor" strokeWidth="2.500">
    <circle cx={cx} cy={cy} r={r} />
    {Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      return <path key={i} d={`M${cx - Math.cos(a) * r} ${cy - Math.sin(a) * r}L${cx + Math.cos(a) * r} ${cy + Math.sin(a) * r}`} strokeWidth="1" />;
    })}
    <path d={`M${cx} ${cy}L${cx - r * 0.6} 160M${cx} ${cy}L${cx + r * 0.6} 160`} />
  </g>
);

const LAND: Record<string, ReactNode> = {
  london: (
    <>
      <path d="M58 160V62h3l7-22 7 22h3v98zM150 160l14-112 14 112z" />
      <path d="M196 160v-46h10V96l8-8 8 8v18h36V96l8-8 8 8v18h10v46h-22v-26h-44v26z" />
      <circle cx="68" cy="76" r="6" fill="var(--va)" />
      {wheel(112, 112, 34)}
    </>
  ),
  paris: (
    <>
      <path d="M160 24l5 34 10 44 26 58h-24q-17-36-34 0h-24l26-58 10-44z" />
      <path d="M44 160v-52h54v52H84v-28q-13-16-26 0v28zM226 160v-30q22-34 44 0v30z" />
    </>
  ),
  'monte-carlo': (
    <>
      <path d="M0 160V96l40-26 44 34 40-52 52 58 36-22 60 40 48-12v44z" opacity=".55" />
      <path d="M92 160v-38h20v-16q10-16 20 0v16h40v-16q10-16 20 0v16h20v38z" />
      <path d="M232 158l10-44 24 40zM238 160h36l-6 8h-24z" fill="var(--va)" />
    </>
  ),
  'las-vegas': (
    <>
      <path d="M62 160l42-62 42 62zM176 160V52h10V34h6v18h10v108zM214 160V84h40v76z" />
      <path d="M20 160V108h32v52z" />
      {wheel(284, 116, 28)}
      <path d="M104 98l3-60h-6z" fill="var(--va)" opacity=".7" />
    </>
  ),
  macau: (
    <>
      <path d="M150 160V78q-26-16-14-40 12 12 24-14 12 26 24 14 12 24-14 40v82z" />
      <path d="M50 160v-18h8v-20h-8l27-14 27 14h-8v20h8v18zM216 160V58h5l4-30 4 30h5v102z" />
      <path d="M58 122h38" stroke="var(--va)" strokeWidth="3" />
    </>
  ),
  tokyo: (
    <>
      <path d="M20 160l74-86 16 6 74 80z" opacity=".5" />
      <path d="M78 90l16-16 16 6 12 12-14-3-8 6-9-6z" fill="#fff" opacity=".85" />
      <path d="M214 30l4 40 8 40 20 50h-18l-14-30-14 30h-18l20-50 8-40z" />
      <path d="M24 160v-34h-8v-6h56v6h-8v34h-6v-26H30v26zM126 160v-58h30v58z" />
    </>
  ),
  dubai: (
    <>
      <path d="M152 160V104h5V72h5V40l3-32 3 32v32h5v32h5v56z" />
      <path d="M62 160q-4-62 36-98v98zM226 160V92l22-16v84zM254 160V104h22v56z" />
      <path d="M0 160q60-26 120 0zM200 160q60-22 120 0z" fill="var(--va)" opacity=".55" />
    </>
  ),
  rio: (
    <>
      <path d="M0 160q40-30 64-28 22-66 46-66 26 0 38 60 40-8 70 12 50-10 102 22z" opacity=".6" />
      <path d="M196 160q34-96 58-96 30 0 50 96z" />
      <path d="M106 66V46H88v-5h18v-7a4 4 0 0 1 8 0v7h18v5h-18v20z" />
    </>
  ),
};

export function Skyline({ id }: { id: string }) {
  return (
    <svg className="skyline" viewBox="0 0 320 180" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <circle cx="248" cy="44" r="17" fill="var(--va)" opacity=".85" />
      <path d="M0 160V118h22v-14h20v20h18V92h24v30h22v-16h26v22h22V98h20v24h26v-18h24v26h22V94h24v22h26v44z" fill="currentColor" opacity=".25" />
      <g fill="currentColor">{LAND[id]}</g>
      <path d="M0 160h320v20H0z" fill="currentColor" />
      <path d="M0 168h320M30 174h70M150 174h110" stroke="var(--va)" strokeWidth="1.200" opacity=".5" />
    </svg>
  );
}
