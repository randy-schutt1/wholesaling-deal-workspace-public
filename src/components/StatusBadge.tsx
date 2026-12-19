/**
 * Pill for a pipeline stage or any short status. Tone drives colour, but the label always
 * ships the meaning — colour is never the only signal (design brief, WCAG 2.2 AA).
 */

export type BadgeTone = 'blue' | 'amber' | 'green' | 'purple' | 'slate' | 'red';

/** Stage → tone. Keeps every stage pill consistent wherever it is rendered. */
const STAGE_TONES: Record<string, BadgeTone> = {
  RESEARCH: 'slate',
  READY_TO_CALL: 'amber',
  CONTACT_ATTEMPTED: 'slate',
  CONTACTED: 'blue',
  QUALIFIED: 'blue',
  ANALYSIS: 'green',
  OFFER_MADE: 'purple',
  FOLLOW_UP: 'amber',
  UNDER_CONTRACT: 'purple',
  TITLE_DUE_DILIGENCE: 'purple',
  DISPOSITION: 'blue',
  CLOSING: 'green',
  CLOSED: 'green',
  DEAD: 'red',
};

export function toneForStage(stage: string): BadgeTone {
  return STAGE_TONES[stage] ?? 'slate';
}

export function StatusBadge({ label, tone = 'slate', title }: {
  label: string; tone?: BadgeTone; title?: string;
}) {
  return <span className={`pill pill-${tone}`} title={title}>{label}</span>;
}
