const paths = {
  layers: "m2 7 10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5",
  architecture: "M9 3h6v5H9z M2 16h6v5H2z M16 16h6v5h-6z M12 8v4 M5 16v-4h14v4",
  trace: "M5 8v8m0-3h8a5 5 0 0 0 5-5 M5 2.5a2.5 2.5 0 1 0 .01 0 M5 16a2.5 2.5 0 1 0 .01 0 M18 3a2.5 2.5 0 1 0 .01 0",
  coverage: "M3 3v17h18 M7 15v-4 M12 15V6 M17 15V9",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  external: "M6 18 18 6 M7 6h11v11",
  folder: "M3 5h7l2 3h9v11H3z",
  terminal: "m4 6 6 6-6 6m9 0h7",
  branch: "M6 8v8 M7 13c6 0 10-1 10-5 M6 3a2.5 2.5 0 1 0 .01 0 M6 16a2.5 2.5 0 1 0 .01 0 M17 3a2.5 2.5 0 1 0 .01 0",
  link: "m10 14 4-4 M8.5 16 7 17.5a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0 M15.5 8 17 6.5a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0",
  github: "M9 20c-4 1-4-2-6-2m12 5v-4a3.5 3.5 0 0 0-1-2.7c3.3-.4 6.8-1.6 6.8-7.3A5.7 5.7 0 0 0 19.3 5a5.3 5.3 0 0 0-.1-3.9S18 0.8 15 2.6a14 14 0 0 0-7 0C5 .8 3.8 1.1 3.8 1.1A5.3 5.3 0 0 0 3.7 5a5.7 5.7 0 0 0-1.5 4c0 5.7 3.5 6.9 6.8 7.3A3.5 3.5 0 0 0 8 19v4",
} as const;

export function ExplorerIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
