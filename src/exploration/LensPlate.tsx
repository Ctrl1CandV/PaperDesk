/** Three small scientific plates, drawn in the same two inks as the landscape. */
export function LensPlate({ rank }: { rank: number }) {
  const structures = rank % 3 === 2, network = rank % 3 === 0;
  return <svg viewBox="0 0 154 106" className="lens-plate" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <path opacity=".4" strokeDasharray="2 3" d="M7 53h140M77 4v98M12 88h130M12 18h130" />
    <circle cx="77" cy="53" r="42" opacity=".35" />
    {structures ? <>
      <path d="M31 32v41m46-63v42m46-20v41M77 55v41" strokeDasharray="3 2" />
      {[42,21,0].map(dy => <g key={dy} transform={`translate(0 ${dy})`}>
        <path d="M31 32l46-21 46 21-46 21z" fill="var(--plate-bg)" />
        {[1,2,3,4].map(n => <path key={n} d={`M${31+9.2*n} ${32-4.2*n}l46 21M${31+9.2*n} ${32+4.2*n}l46-21`} opacity=".55" strokeWidth=".8"/>)}
      </g>)}
      <path d="M59 32l18-8 18 8-18 8z" fill="var(--plate-accent)" stroke="none"/>
    </> : network ? <>
      {[0,60,120].map(angle => <ellipse key={angle} cx="77" cy="53" rx="56" ry="19" transform={`rotate(${angle} 77 53)`} />)}
      <path d="M21 53l84-48v96z" opacity=".75" strokeDasharray="2 3"/>
      <circle cx="77" cy="53" r="9" fill="var(--plate-accent)" stroke="none"/>
      {[0,120,240].map(angle => <circle key={angle} cx="21" cy="53" r="4" fill="currentColor" transform={`rotate(${angle} 77 53)`} />)}
    </> : <>
      <path d="M76 20l-3 64h8l-3-64M67 84h20l6 5H61zM33 34l88-11" strokeWidth="2"/>
      <circle cx="77" cy="28.5" r="5" fill="var(--plate-accent)" />
      {[[41,33],[113,24]].map(([x,y]) => <g key={x} transform={`translate(${x} ${y})`}>
        <path d="M-21 34 0 0l21 34M0 0v34" />
        <path d="M-21 34h42q-21 24-42 0z" fill="currentColor"/>
        <path d="M-11 38h22" stroke="var(--plate-bg)"/>
      </g>)}
    </>}
  </svg>;
}
