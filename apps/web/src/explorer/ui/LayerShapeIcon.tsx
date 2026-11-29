import type { GraphNode } from "@codescope/analysis-engine";

export function LayerShapeIcon({ kind }: { readonly kind: GraphNode["kind"] }) {
  switch (kind) {
    case "component":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="2.5" y="3.5" width="11" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <rect x="6.5" y="7.5" width="11" height="9" rx="2" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
    case "api-call":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <polygon points="4,3 16,3 18.5,10 16,17 4,17 1.5,10" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7 10h6M10.5 7.5L13 10l-2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "route":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h10l4 5-4 5H3V5z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="7" cy="10" r="1.4" fill="currentColor" />
        </svg>
      );
    case "middleware":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <polygon points="10,2 18,10 10,18 2,10" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M7.5 10h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "handler":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <polygon points="6.5,2.5 13.5,2.5 17.5,6.5 17.5,13.5 13.5,17.5 6.5,17.5 2.5,13.5 2.5,6.5" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 7.5L5.5 10 8 12.5M12 7.5l2.5 2.5L12 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "service":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="3" y="3" width="14" height="14" rx="1.5" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" />
          <path d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "event-hook":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="2" fill="currentColor" />
          <path d="M5.5 5.5a6.4 6.4 0 0 0 0 9M14.5 5.5a6.4 6.4 0 0 1 0 9M3 3a10 10 0 0 0 0 14M17 3a10 10 0 0 1 0 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "prisma-model":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <ellipse cx="10" cy="5" rx="6.5" ry="2.4" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.6" />
          <path d="M3.5 5v10c0 1.3 2.9 2.4 6.5 2.4s6.5-1.1 6.5-2.4V5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M3.5 10c0 1.3 2.9 2.4 6.5 2.4s6.5-1.1 6.5-2.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "file":
      return (
        <svg className="cs-layer-icon" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 2.5h6.5L15.5 6.5v11H5z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M11.5 2.5v4h4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      );
  }
}
