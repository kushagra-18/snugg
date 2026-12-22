/** Nib, a dormouse who sleeps on the job so you can too. */
export function Mascot({
  size = 160,
  awake = false,
  className = "",
}: {
  size?: number;
  awake?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 200 160"
      width={size}
      height={size * 0.8}
      className={`mascot ${className}`}
      aria-hidden="true"
    >
      <ellipse cx="108" cy="149" rx="76" ry="7" fill="var(--nib-shadow)" />
      <g className="mascot-body">
        <path
          d="M34 112C30 62 66 30 108 30c42 0 70 32 68 72-1 26-20 42-46 42H70c-20 0-34-12-36-32Z"
          fill="var(--nib-fur)"
        />
        <path
          d="M112 42c30 3 50 26 50 54"
          fill="none"
          stroke="var(--nib-fur-light)"
          strokeWidth="7"
          strokeLinecap="round"
          opacity=".55"
        />
      </g>
      <g className="mascot-head">
        <circle cx="38" cy="66" r="21" fill="var(--nib-fur-dark)" />
        <circle cx="39.500" cy="67.500" r="13" fill="var(--nib-ear)" />
        <circle cx="106" cy="62" r="21" fill="var(--nib-fur-dark)" />
        <circle cx="104.500" cy="64" r="13" fill="var(--nib-ear)" />
        <path
          d="M29 99c0-21 18-34 44-34s45 13 45 34c0 19-22 33-45 33S29 118 29 99Z"
          fill="var(--nib-fur-light)"
        />
        <path
          d="M52 115c1-9 10-14 21-14s20 5 21 14c1 9-10 17-21 17s-22-8-21-17Z"
          fill="var(--nib-cream)"
        />
        <ellipse cx="42" cy="110" rx="6.500" ry="4.500" fill="var(--nib-blush)" />
        <ellipse cx="105" cy="109" rx="6.500" ry="4.500" fill="var(--nib-blush)" />
        <g
          fill="none"
          stroke="var(--nib-ink)"
          strokeWidth="1.500"
          strokeLinecap="round"
          opacity=".5"
        >
          <path d="M53 113 35 116M54 118l-16 6M94 113l18 2M93 118l16 5" />
        </g>
        {awake ? (
          <g fill="var(--nib-ink)">
            <circle cx="54" cy="96" r="5.500" />
            <circle cx="92" cy="96" r="5.500" />
            <circle cx="56" cy="94" r="1.800" fill="var(--nib-cream)" />
            <circle cx="94" cy="94" r="1.800" fill="var(--nib-cream)" />
          </g>
        ) : (
          <g fill="none" stroke="var(--nib-ink)" strokeWidth="3" strokeLinecap="round">
            <path d="M47 96c3 5 11 5 14 0" />
            <path d="M85 96c3 5 11 5 14 0" />
          </g>
        )}
        <ellipse cx="73" cy="107" rx="5" ry="3.800" fill="var(--nib-nose)" />
        <path
          d="M73 111v3m0 0c-1.500 3-5.500 3-7 .8M73 114c1.500 3 5.500 3 7 .8"
          fill="none"
          stroke="var(--nib-ink)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
      <g className="mascot-tail">
        <path
          d="M176 92c12 26-4 54-44 56-26 1.300-52 2-80-1-9-1-13-7-8-11 4-3.500 12-3 22-2.500 34 1.600 66 1.500 80-6 9-5 11-14 9-26-1.500-12 15-23 21-9.500Z"
          fill="var(--nib-fur-dark)"
        />
        <path
          d="M52 147c-9-1-13-7-8-11 4-3.500 12-3 22-2.500 4 .2 8 .3 12 .4-4 3-4 5-1 7-5 1-5 4-2 7-8 0-15-.2-23-.9Z"
          fill="var(--nib-cream)"
        />
      </g>
    </svg>
  );
}
