const paths = {
  understand: "M12 3a7 7 0 0 0-4 12.7V18a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.3A7 7 0 0 0 12 3z M9 21h6",
  explore: "M12 2a10 10 0 1 0 .01 0 M16.2 7.8l-2.1 6.3-6.3 2.1 2.1-6.3z",
  investigate: "M9 3h6v5H9z M2 16h6v5H2z M16 16h6v5h-6z M12 8v4 M5 16v-4h14v4",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  plus: "M12 5v14 M5 12h14",
  close: "m6 6 12 12 M18 6 6 18",
  search: "M10.5 3.5a7 7 0 1 0 .01 0 M16 16l5 5",
  settings: "M3 7h5m5 0h8 M3 17h10m5 0h3 M8 4h5v6H8z M13 14h5v6h-5z",
  commit: "M2 12h5m10 0h5 M12 7a5 5 0 1 0 .01 0",
  file: "M5 2h9l5 5v15H5z M14 2v6h5 M8 13h8 M8 17h5",
  chevron: "m9 5 7 7-7 7",
  check: "m4 12 5 5L20 6",
  inspector: "M3 4h18v16H3z M9 4v16 M12 9h6m-6 4h4",
  percent: "m6 18 12-12 M7 4a3 3 0 1 0 .01 0 M17 14a3 3 0 1 0 .01 0",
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
  shield: "M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z M9 12l2 2 4-4",
  sparkles: "M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z M19 16l.8 1.8L21.5 18l-1.7.8L19 20.5l-.8-1.7-1.7-.8 1.7-.8z",
  database: "M12 4c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  server: "M3 4h18v6H3z M3 14h18v6H3z M7 7h.01 M7 17h.01",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20 M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z",
  alert: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z M12 9v4 M12 17h.01",
  sun: "M12 7a5 5 0 1 0 .01 0 M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M6.3 17.7l-1.4 1.4 M19.1 4.9l-1.4 1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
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
