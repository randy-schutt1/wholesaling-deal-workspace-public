import { PPL_PROVIDERS } from '../domain/leadIdentity';

/** "Also a PPL lead" as entered on a form (D-150). '' provider = provider unknown. */
export interface PplChoice { provider: string; providerRef: string; receivedAt: string }

/** A fresh choice: the owner's own vendor preselected, no reference, no date — never today by default. */
export const blankPplChoice = (): PplChoice => ({ provider: PPL_PROVIDERS[0] ?? '', providerRef: '', receivedAt: '' });
