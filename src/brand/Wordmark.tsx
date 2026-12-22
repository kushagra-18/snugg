/** Drawn, not typeset, so it looks the same everywhere. */
export function Wordmark({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 186 62"
      height={height}
      width={(height * 186) / 62}
      className={className}
      role="img"
      aria-label="snugg"
      fill="none"
      stroke="currentColor"
      strokeWidth="9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M27 14c-3-4-7-5.500-11.500-5.500C10 8.500 6 11 6 15c0 9 22 5 22 15.500 0 5-5 8-11 8-5 0-9.500-2-12-6" />
      <path d="M42 38V9m0 13c0-8 5-13.500 12-13.500S66 13 66 21v17" />
      <path d="M80 9v16c0 8 4.500 13.500 12 13.500S104 33 104 25V9m0 16v13" />
      <path d="M142 23.500a12.500 15 0 1 1-25 0 12.500 15 0 0 1 25 0ZM142 9v35c0 8-5 12.500-12.500 12.500-5 0-9-2-11.500-5" />
      <path d="M180 23.500a12.500 15 0 1 1-25 0 12.500 15 0 0 1 25 0ZM180 9v35c0 8-5 12.500-12.500 12.500-5 0-9-2-11.500-5" />
    </svg>
  );
}
