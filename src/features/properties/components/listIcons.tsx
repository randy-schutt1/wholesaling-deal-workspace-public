/**
 * Three glyphs the shared icon set does not carry: table rows, card grid, and a download
 * arrow. They live beside the components that use them rather than in `components/icons.tsx`
 * because nothing else in the app needs them, and they follow the same drawing conventions
 * as the shared set (24×24 box, 1.7 stroke, currentColor) so they sit correctly next to it.
 */

function Glyph({ size = 16, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg
      className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false"
    >
      {children}
    </svg>
  );
}

/** Table / list rows. */
export function ListIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </Glyph>
  );
}

/** Card grid. */
export function GridIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z" />
    </Glyph>
  );
}

/** Column chooser. */
export function ColumnsIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M4.5 4.5h15v15h-15zM9.5 4.5v15M14.5 4.5v15" />
    </Glyph>
  );
}

/** Download / export. */
export function DownloadIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M12 4v11M8 11l4 4 4-4M4.5 19.5h15" />
    </Glyph>
  );
}
