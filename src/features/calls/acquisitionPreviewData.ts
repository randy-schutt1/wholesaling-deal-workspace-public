// Synthetic visual-proposal fixtures only. No repository writes or queue-engine claims.
export type PreviewScenario = 'NORMAL' | 'OVERFLOW' | 'SHORTAGE' | 'OFF_DAY' | 'EMPTY' | 'COMPLETE';
export type PreviewGroup = 'HOT' | 'CALLBACK' | 'WARM' | 'OVERDUE' | 'COLD' | 'FRESH' | 'FSBO' | 'NURTURE';
export interface PreviewLead {
  id: string; name: string; address: string; phone: string; group: PreviewGroup;
  age: number; attempt: number; source: string; reason: string; previous: string;
  next: string;
}
export const PREVIEW_GROUPS: { id: PreviewGroup; label: string; short: string }[] = [
  { id: 'HOT', label: 'Hot callbacks', short: 'Hot' },
  { id: 'CALLBACK', label: 'Seller callbacks', short: 'Callback' },
  { id: 'WARM', label: 'Warm follow-ups', short: 'Warm' },
  { id: 'OVERDUE', label: 'Overdue follow-ups', short: 'Overdue' },
  { id: 'COLD', label: 'Cold cadence', short: 'Cold' },
  { id: 'FRESH', label: 'Fresh Zolo', short: 'Fresh' },
  { id: 'FSBO', label: 'Zillow FSBO', short: 'FSBO' },
  { id: 'NURTURE', label: 'Nurture', short: 'Nurture' },
];
export const PREVIEW_SCENARIOS: { id: PreviewScenario; label: string }[] = [
  { id: 'NORMAL', label: 'Normal working day' },
  { id: 'OVERFLOW', label: '126 due / capacity overflow' },
  { id: 'SHORTAGE', label: '41 due / below minimum' },
  { id: 'OFF_DAY', label: 'Off day / promised callback' },
  { id: 'EMPTY', label: 'No calls / inventory exhausted' },
  { id: 'COMPLETE', label: 'Calling block complete' },
];
const NAMES = ['Anna Brooks', 'Luis Carter', 'Maya Evans', 'James Reed', 'Nora Lee', 'Omar Davis'];
const REASONS: Record<PreviewGroup, string> = {
  HOT: 'Hot seller requested a callback at 9:30 AM. Due now; seller commitment comes first.',
  CALLBACK: 'Seller requested today at 10:00 AM. The requested time has arrived.',
  WARM: 'Qualified seller follow-up due today. Discuss their timeline and agreed next step.',
  OVERDUE: 'Follow-up was due yesterday. Still owed; its original due date is retained.',
  COLD: 'No response after the previous attempt. Day 7 of the saved cold sequence.',
  FRESH: 'Released from Zolo Club inventory today. No attempt yet in this active cycle.',
  FSBO: 'Supplemental Zillow FSBO opportunity with a verified callable contact in this sample.',
  NURTURE: 'Long-term follow-up is due today. Return to the seller’s agreed plan.',
};
export function previewData(scenario: PreviewScenario) {
  const counts: Record<PreviewGroup, number> = scenario === 'OVERFLOW'
    ? { HOT: 6, CALLBACK: 12, WARM: 18, OVERDUE: 24, COLD: 46, FRESH: 20, FSBO: 0, NURTURE: 0 }
    : scenario === 'SHORTAGE'
      ? { HOT: 2, CALLBACK: 3, WARM: 4, OVERDUE: 3, COLD: 20, FRESH: 6, FSBO: 3, NURTURE: 0 }
      : scenario === 'OFF_DAY'
        ? { HOT: 0, CALLBACK: 1, WARM: 0, OVERDUE: 0, COLD: 0, FRESH: 0, FSBO: 0, NURTURE: 0 }
        : scenario === 'EMPTY' || scenario === 'COMPLETE'
          ? { HOT: 0, CALLBACK: 0, WARM: 0, OVERDUE: 0, COLD: 0, FRESH: 0, FSBO: 0, NURTURE: 0 }
          : { HOT: 2, CALLBACK: 3, WARM: 4, OVERDUE: 3, COLD: 13, FRESH: 8, FSBO: 0, NURTURE: 0 };
  const leads: PreviewLead[] = [];
  for (const { id: group } of PREVIEW_GROUPS) {
    for (let index = 0; index < counts[group]; index++) {
      const number = leads.length;
      const age = group === 'FRESH' ? 0 : group === 'COLD' ? 7 : group === 'NURTURE' ? 60 : 11;
      leads.push({
        id: `${group}-${index}`, name: `${NAMES[number % NAMES.length]}${number >= NAMES.length ? ` · sample ${number + 1}` : ''}`,
        address: `${100 + number} Example Avenue`, phone: `${number >= 100 ? '954' : '561'}-555-${String(100 + number % 100).padStart(4, '0')}`,
        group, age, attempt: group === 'FRESH' ? 1 : group === 'COLD' ? 4 : 3,
        source: group === 'FSBO' ? 'Zillow FSBO' : 'Zolo Club', reason: REASONS[group],
        previous: group === 'FRESH' ? 'No previous call in this cycle.' : group === 'COLD' ? 'Sep 29 · No answer; voicemail left.' : 'Oct 1 · Connected; asked for a follow-up.',
        next: group === 'FRESH' ? 'Oct 5, 9:00 AM ET · Day 1, shifted to next working day'
          : group === 'COLD' ? 'Oct 10, 9:00 AM ET · Day 14 cadence'
            : 'Oct 5, 10:00 AM ET · Preserve the custom follow-up plan',
      });
    }
  }
  return {
    leads, completed: scenario === 'NORMAL' ? 42 : scenario === 'COMPLETE' ? 75 : 0,
    released: scenario === 'NORMAL' || scenario === 'OVERFLOW' || scenario === 'COMPLETE' ? 20 : scenario === 'SHORTAGE' ? 6 : 0,
    firstAttempts: scenario === 'NORMAL' ? 12 : scenario === 'COMPLETE' ? 20 : 0,
    inventory: scenario === 'EMPTY' || scenario === 'SHORTAGE' ? 0 : 320,
    waiting: scenario === 'EMPTY' || scenario === 'COMPLETE' ? 0 : 3,
  };
}
