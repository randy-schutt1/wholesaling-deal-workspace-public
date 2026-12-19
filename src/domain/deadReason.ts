/**
 * The dead reason a close-out records, when the operator picks "Other" (D-140).
 *
 * "Other" on its own tells nobody anything six weeks later. The operator either says what happened
 * in a comment, or has already said it in the note / summary the same dialog asked for — and
 * retyping it is the friction that turns every close-out into a bare "Other". So: the comment if
 * there is one, else that note, recorded as "Other — …". With neither, there is no reason yet.
 */
export function isOtherReason(choice: string): boolean {
  return choice.trim().toLowerCase() === 'other';
}

export function resolveDeadReason(choice: string, comment: string, fallbackNote = ''): string {
  if (!isOtherReason(choice)) return choice.trim();
  const text = comment.trim() || fallbackNote.trim();
  return text ? `Other — ${text.replace(/\s+/g, ' ')}` : '';
}

/** The message shown when "Other" was picked and nothing says what happened. */
export const OTHER_NEEDS_COMMENT = 'You picked "Other" — say what happened in the comment box.';
