import { useId } from "react";

/**
 * The app's mark: a map pin with a sun over the sea, `size` pixels high and wide. Decoration: the app's name is always
 * next to it. Its colours are the brand's own, the same in every theme and in light and dark mode (FR-84).
 */
export function AppLogo({ size }: { size: number }) {
  // Its own per mark: the login page has two.
  const clipId = useId();
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" data-block="app-logo">
      <rect width="32" height="32" rx="7" fill="#0d9488" />
      <clipPath id={clipId}>
        <circle cx="16" cy="13" r="5.6" />
      </clipPath>
      <path d="M16 29.2S6.6 20.6 6.6 13a9.4 9.4 0 0 1 18.8 0C25.4 20.6 16 29.2 16 29.2z" fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <rect x="10" y="7" width="12" height="12" fill="#fed7aa" />
        <circle cx="16" cy="13.6" r="3.1" fill="#f97316" />
        <path d="M10 15.2q1.5-1.3 3 0t3 0 3 0 3 0V19H10z" fill="#0f766e" />
      </g>
    </svg>
  );
}
