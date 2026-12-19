/**
 * Inline stroke icons.
 *
 * Hand-drawn 24×24 paths rather than an icon dependency: the workspace ships zero runtime
 * deps in the UI path, and an icon font/package would be the largest thing in the bundle
 * for the ~30 glyphs this app actually uses. Every icon is `currentColor` + `stroke`, so a
 * caller controls colour with plain CSS.
 */

export type IconName =
  | 'grid' | 'home' | 'funnel' | 'clock' | 'script' | 'settings' | 'mail' | 'upload'
  | 'user-plus' | 'phone' | 'clipboard-check' | 'handshake' | 'dollar' | 'briefcase'
  | 'bar-chart' | 'send' | 'user' | 'key' | 'wrench' | 'alarm' | 'message'
  | 'flame' | 'trending-up' | 'circle' | 'recycle' | 'tag'
  | 'calendar' | 'filter' | 'link' | 'chevron-down' | 'chevron-right' | 'arrow-up'
  | 'arrow-down' | 'arrow-right' | 'minus' | 'info' | 'alert' | 'play' | 'check' | 'search';

/** Path data only — the wrapper supplies size, stroke width, join and colour. */
const PATHS: Record<IconName, string> = {
  'grid': 'M4 10.5 12 4l8 6.5M6 9.5V20h12V9.5',
  'home': 'M4 10.5 12 4l8 6.5M6 9.5V20h12V9.5M10 20v-5h4v5',
  'funnel': 'M4 5h16l-6 7.5V20l-4-2.5v-5z',
  'clock': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2',
  'script': 'M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20V4a.5.5 0 0 1 .5-.5zM14 3.5V8h4M9.5 12.5h5M9.5 16h5',
  'settings': 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 15a1.4 1.4 0 0 0 .28 1.55l.05.05a1.7 1.7 0 1 1-2.4 2.4l-.05-.05a1.4 1.4 0 0 0-1.55-.28 1.4 1.4 0 0 0-.85 1.29V20a1.7 1.7 0 1 1-3.4 0v-.07a1.4 1.4 0 0 0-.92-1.29 1.4 1.4 0 0 0-1.55.28l-.05.05a1.7 1.7 0 1 1-2.4-2.4l.05-.05a1.4 1.4 0 0 0 .28-1.55 1.4 1.4 0 0 0-1.29-.85H4a1.7 1.7 0 1 1 0-3.4h.07a1.4 1.4 0 0 0 1.29-.92 1.4 1.4 0 0 0-.28-1.55l-.05-.05a1.7 1.7 0 1 1 2.4-2.4l.05.05a1.4 1.4 0 0 0 1.55.28H9a1.4 1.4 0 0 0 .85-1.29V4a1.7 1.7 0 1 1 3.4 0v.07a1.4 1.4 0 0 0 .85 1.29 1.4 1.4 0 0 0 1.55-.28l.05-.05a1.7 1.7 0 1 1 2.4 2.4l-.05.05a1.4 1.4 0 0 0-.28 1.55V9a1.4 1.4 0 0 0 1.29.85H20a1.7 1.7 0 1 1 0 3.4h-.07a1.4 1.4 0 0 0-1.29.85z',
  'mail': 'M3.5 6.5h17v11h-17zM3.5 7l8.5 6 8.5-6',
  'upload': 'M12 16V4.5M8 8l4-4 4 4M4.5 15v4.5h15V15',
  'user-plus': 'M15.5 20v-1.5a4 4 0 0 0-4-4h-3a4 4 0 0 0-4 4V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM18.5 8v5M21 10.5h-5',
  'phone': 'M20 16.4v2.3a1.5 1.5 0 0 1-1.64 1.5 15 15 0 0 1-6.53-2.32 14.7 14.7 0 0 1-4.53-4.53A15 15 0 0 1 4.98 6.8 1.5 1.5 0 0 1 6.47 5.2h2.3a1.5 1.5 0 0 1 1.5 1.29c.1.72.27 1.42.51 2.1a1.5 1.5 0 0 1-.34 1.58l-.97.98a12 12 0 0 0 4.53 4.53l.97-.97a1.5 1.5 0 0 1 1.58-.34c.68.24 1.38.41 2.1.51a1.5 1.5 0 0 1 1.29 1.52z',
  'clipboard-check': 'M9.5 4.5h5M9 3.5h6a1 1 0 0 1 1 1v1H8v-1a1 1 0 0 1 1-1zM16 5.5h2.5v15H5.5v-15H8M9 13l2.2 2.2L15.5 11',
  'handshake': 'M11 7.5 8.6 9.9a1.7 1.7 0 0 0 2.4 2.4l1.5-1.5 3.2 3.2M3.5 8.5 7 5h4l2 2 2-2h4l3.5 3.5M6.5 15.5l2 2M9.5 13.5l3.5 3.5M13 12l3.5 3.5M20.5 8.5v6l-2 2M3.5 8.5v6l2 2',
  'dollar': 'M12 3.5v17M15.8 7H10.2a2.7 2.7 0 0 0 0 5.4h3.6a2.7 2.7 0 0 1 0 5.4H8',
  'briefcase': 'M4 8.5h16v11H4zM9 8.5v-2a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6.5v2M4 13h16',
  'bar-chart': 'M6 20V11M12 20V5M18 20v-6M3.5 20h17',
  'send': 'M20.5 4 3.8 10.4a.4.4 0 0 0 0 .74l6.7 2.5 2.5 6.7a.4.4 0 0 0 .74 0zM10.6 13.4 20.5 4',
  'user': 'M19 20v-1.6a4.4 4.4 0 0 0-4.4-4.4H9.4A4.4 4.4 0 0 0 5 18.4V20M12 11a3.6 3.6 0 1 0 0-7.2A3.6 3.6 0 0 0 12 11z',
  'key': 'M15.5 3.5a5 5 0 1 0-4.28 7.6L4 18.3V20.5h3v-2h2v-2h2l1.28-1.28A5 5 0 0 0 15.5 3.5zM16.4 7.6h.01',
  'wrench': 'M14.8 6.2a4 4 0 0 0 5.15 5.15l-8.2 8.2a2.4 2.4 0 1 1-3.4-3.4l8.2-8.2zM14.8 6.2 17.6 3.4M19.95 11.35l2.8-2.8',
  'alarm': 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9.5V13l2.2 1.6M5 5 2.8 7.2M19 5l2.2 2.2',
  'message': 'M20.5 12.7a7.2 7.2 0 0 1-7.7 7.2 8.2 8.2 0 0 1-3-.72L4 20.5l1.32-5.8a8.2 8.2 0 0 1-.72-3 7.2 7.2 0 0 1 7.2-7.7h.5a7.2 7.2 0 0 1 8.2 8.2z',
  'flame': 'M12 21c3.6 0 6.2-2.4 6.2-5.6 0-3.8-3.2-5.9-4.4-9.4-1.2 1.6-.6 3.4-1.8 4.6-.8-.8-1-2-1-3.2-2 1.6-5.2 4.2-5.2 8 0 3.2 2.6 5.6 6.2 5.6z',
  'trending-up': 'M3.5 16.5 9.5 10l3.5 3.5L20.5 6M15.5 6h5v5',
  'circle': 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z',
  'recycle': 'M8.6 5.8 6.4 9.6M15.4 5.8l4 6.9M12.6 20.2H8.2M4.5 12.7 2.9 15.5a1.6 1.6 0 0 0 1.4 2.4h3.9M19.5 11.3l1.6 2.8a1.6 1.6 0 0 1-1.4 2.4h-3.9M9.7 4.2a1.6 1.6 0 0 1 2.8 0M6.5 14.6 8.2 17.9l-3.3 1M17.6 16.5l-1.7 3.4 3.3.9',
  'tag': 'M20.5 12.9 13 20.4a1.7 1.7 0 0 1-2.4 0l-7-7V4.5h8.9l8 8a1.7 1.7 0 0 1 0 .4zM8 8.5h.01',
  'calendar': 'M4.5 6.5h15v14h-15zM8 3.5v4M16 3.5v4M4.5 11h15',
  'filter': 'M3.5 5.5h17l-6.6 8v5.5l-3.8-2.3V13.5z',
  'link': 'M10.2 13.8a3.8 3.8 0 0 0 5.7.4l2.3-2.3a3.8 3.8 0 0 0-5.4-5.4l-1.3 1.3M13.8 10.2a3.8 3.8 0 0 0-5.7-.4l-2.3 2.3a3.8 3.8 0 0 0 5.4 5.4l1.3-1.3',
  'chevron-down': 'm7 10 5 5 5-5',
  'chevron-right': 'm10 7 5 5-5 5',
  'arrow-up': 'M12 19.5v-15M5.5 11 12 4.5 18.5 11',
  'arrow-down': 'M12 4.5v15M5.5 13 12 19.5 18.5 13',
  'arrow-right': 'M4.5 12h15M13 5.5l6.5 6.5-6.5 6.5',
  'minus': 'M6 12h12',
  'info': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16v-4.5M12 8.2h.01',
  'alert': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v4.8M12 16.2h.01',
  'play': 'M7.5 4.7 19 12 7.5 19.3z',
  'check': 'm5 12.5 4.5 4.5L19 7.5',
  'search': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5 16 16',
};

export interface IconProps {
  name: IconName;
  /** Pixel size for both axes. */
  size?: number;
  strokeWidth?: number;
  className?: string;
  /** Set only when the icon is the sole carrier of meaning; otherwise it stays aria-hidden. */
  title?: string;
}

export function Icon({ name, size = 18, strokeWidth = 1.7, className = '', title }: IconProps) {
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}
      focusable="false"
    >
      {title && <title>{title}</title>}
      <path d={PATHS[name]} />
    </svg>
  );
}
