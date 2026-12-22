/** The meadow Nib lives in. Day or night, depending on the theme. */
export const Scene = () => (
  <div aria-hidden="true" className="scene pointer-events-none fixed inset-0 overflow-hidden">
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 size-full">
      <g className="scene-stars" fill="#f4ecd8">
        {[[140, 150], [310, 310], [420, 90], [560, 240], [700, 120], [905, 200], [1010, 70], [1130, 300], [1390, 380], [1480, 130], [70, 420], [1540, 470], [240, 520], [1230, 90]].map(([x, y], n) => (
          <circle key={x} cx={x} cy={y} r={n % 3 ? 1.8 : 2.8} opacity={n % 2 ? 0.55 : 0.85} />
        ))}
      </g>
      <circle className="scene-orb" cx="1270" cy="330" r="78" />
      <g className="scene-clouds" fill="var(--cloud)">
        <path d="M250 300a34 34 0 0 1 4-68 58 58 0 0 1 108-22 46 46 0 0 1 76 32 30 30 0 0 1 2 58Z" />
        <path d="M1010 210a24 24 0 0 1 3-48 40 40 0 0 1 75-15 32 32 0 0 1 53 22 21 21 0 0 1 1 41Z" />
      </g>
      <path d="M0 690c170-90 330-70 520-10s330 20 520-70 380-50 560 40v350H0Z" fill="var(--hill-1)" />
      <path d="M0 780c220-80 420-30 640-10s420-90 620-60 260 60 340 50v240H0Z" fill="var(--hill-2)" />
      <g fill="var(--tree)">
        {[[150, 750, 1], [214, 748, 0.75], [1440, 742, 1], [1372, 730, 0.7], [540, 772, 0.6]].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path d="M-4 0h8v34h-8Z" fill="#6b5138" />
            <path d="M0-92c26 0 40 26 34 52S16 6 0 6s-28-20-34-46 8-52 34-52Z" />
          </g>
        ))}
      </g>
      <path d="M0 890c260-60 520-50 800-30s560-10 800-40v180H0Z" fill="var(--hill-3)" />
      <g fill="var(--hill-3)">
        {Array.from({ length: 54 }, (_, n) => {
          const x = n * 30 + ((n * 17) % 13);
          const h = 26 + ((n * 29) % 34);
          return <path key={n} d={`M${x} 884q${(n % 5) - 2}-${h * 0.6} ${((n * 7) % 15) - 7}-${h}q3 ${h * 0.6} 7 ${h}Z`} />;
        })}
      </g>
    </svg>
  </div>
);
