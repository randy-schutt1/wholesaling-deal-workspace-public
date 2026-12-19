/**
 * Local time at a lead's location — the calling-hours safeguard on the Calls page (D-127).
 *
 * A safeguard, not a scheduler. It exists so the queue does not put a seller in front of the
 * operator at 7am their time because the operator is two zones east. It makes no legal claim
 * about permissible calling hours; the window is the operator's own setting.
 *
 * The zone comes from the property's STATE, because that is the one location field every lead
 * carries. Thirteen states span two zones; each maps to the zone most of its population is in,
 * and the zone is shown on screen so an edge case is visible rather than silently wrong. A
 * state that cannot be read yields no zone at all, and a lead with no zone is never held back.
 */

const STATE_ZONES: Record<string, string> = {
  AL: 'America/Chicago', AK: 'America/Anchorage', AZ: 'America/Phoenix', AR: 'America/Chicago',
  CA: 'America/Los_Angeles', CO: 'America/Denver', CT: 'America/New_York', DE: 'America/New_York',
  DC: 'America/New_York', FL: 'America/New_York', GA: 'America/New_York', HI: 'Pacific/Honolulu',
  ID: 'America/Boise', IL: 'America/Chicago', IN: 'America/Indiana/Indianapolis',
  IA: 'America/Chicago', KS: 'America/Chicago', KY: 'America/New_York', LA: 'America/Chicago',
  ME: 'America/New_York', MD: 'America/New_York', MA: 'America/New_York', MI: 'America/Detroit',
  MN: 'America/Chicago', MS: 'America/Chicago', MO: 'America/Chicago', MT: 'America/Denver',
  NE: 'America/Chicago', NV: 'America/Los_Angeles', NH: 'America/New_York', NJ: 'America/New_York',
  NM: 'America/Denver', NY: 'America/New_York', NC: 'America/New_York', ND: 'America/Chicago',
  OH: 'America/New_York', OK: 'America/Chicago', OR: 'America/Los_Angeles',
  PA: 'America/New_York', RI: 'America/New_York', SC: 'America/New_York', SD: 'America/Chicago',
  TN: 'America/Chicago', TX: 'America/Chicago', UT: 'America/Denver', VT: 'America/New_York',
  VA: 'America/New_York', WA: 'America/Los_Angeles', WV: 'America/New_York', WI: 'America/Chicago',
  WY: 'America/Denver', PR: 'America/Puerto_Rico',
};

const STATE_NAMES: Record<string, string> = {
  ALABAMA: 'AL', ALASKA: 'AK', ARIZONA: 'AZ', ARKANSAS: 'AR', CALIFORNIA: 'CA', COLORADO: 'CO',
  CONNECTICUT: 'CT', DELAWARE: 'DE', 'DISTRICT OF COLUMBIA': 'DC', FLORIDA: 'FL', GEORGIA: 'GA',
  HAWAII: 'HI', IDAHO: 'ID', ILLINOIS: 'IL', INDIANA: 'IN', IOWA: 'IA', KANSAS: 'KS',
  KENTUCKY: 'KY', LOUISIANA: 'LA', MAINE: 'ME', MARYLAND: 'MD', MASSACHUSETTS: 'MA',
  MICHIGAN: 'MI', MINNESOTA: 'MN', MISSISSIPPI: 'MS', MISSOURI: 'MO', MONTANA: 'MT',
  NEBRASKA: 'NE', NEVADA: 'NV', 'NEW HAMPSHIRE': 'NH', 'NEW JERSEY': 'NJ', 'NEW MEXICO': 'NM',
  'NEW YORK': 'NY', 'NORTH CAROLINA': 'NC', 'NORTH DAKOTA': 'ND', OHIO: 'OH', OKLAHOMA: 'OK',
  OREGON: 'OR', PENNSYLVANIA: 'PA', 'RHODE ISLAND': 'RI', 'SOUTH CAROLINA': 'SC',
  'SOUTH DAKOTA': 'SD', TENNESSEE: 'TN', TEXAS: 'TX', UTAH: 'UT', VERMONT: 'VT', VIRGINIA: 'VA',
  WASHINGTON: 'WA', 'WEST VIRGINIA': 'WV', WISCONSIN: 'WI', WYOMING: 'WY', 'PUERTO RICO': 'PR',
};

/** IANA zone for a US state code or name, or '' when the state is blank or unrecognised. */
export function timezoneForState(state: string): string {
  const raw = state.trim().toUpperCase().replace(/\./g, '');
  if (!raw) return '';
  const code = raw.length === 2 ? raw : STATE_NAMES[raw] ?? '';
  return STATE_ZONES[code] ?? '';
}

/**
 * Formatters per zone, built once. Constructing an `Intl.DateTimeFormat` is expensive — building
 * two per lead made the queue take half a second on a 1,500-lead workspace.
 */
const clockFormatters = new Map<string, { parts: Intl.DateTimeFormat; label: Intl.DateTimeFormat }>();

function formattersFor(zone: string) {
  let f = clockFormatters.get(zone);
  if (!f) {
    f = {
      parts: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }),
      label: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    };
    clockFormatters.set(zone, f);
  }
  return f;
}

/** The local hour (0–23) and a display clock at `now` in `zone`. */
export function localClock(now: Date, zone: string): { hour: number; minute: number; label: string } {
  const f = formattersFor(zone);
  const parts = f.parts.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return { hour, minute, label: f.label.format(now) };
}

export interface CallWindowReading {
  /** '' when the location gives no zone. */
  zone: string;
  /** "7:12 AM EDT", or '' with no zone. */
  localTimeLabel: string;
  /** True when the lead may be offered now. Always true without a zone. */
  inWindow: boolean;
  /** Why not, in the operator's words — '' when in window. */
  note: string;
}

/**
 * Whether it is a reasonable hour to ring someone at this location. `startHour` is inclusive
 * and `endHour` exclusive: with 8 and 21 the last offered minute is 8:59pm local.
 */
export function readCallWindow(
  state: string, now: Date, startHour: number, endHour: number,
): CallWindowReading {
  const zone = timezoneForState(state);
  if (!zone) return { zone: '', localTimeLabel: '', inWindow: true, note: '' };
  const { hour, label } = localClock(now, zone);
  if (hour < startHour) {
    return { zone, localTimeLabel: label, inWindow: false, note: `Too early there (${label})` };
  }
  if (hour >= endHour) {
    return { zone, localTimeLabel: label, inWindow: false, note: `Too late there (${label})` };
  }
  return { zone, localTimeLabel: label, inWindow: true, note: '' };
}
