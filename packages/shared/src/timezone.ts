import { DateTime, IANAZone } from 'luxon';

export interface RecurringAvailabilityRule {
  id: string;
  dayOfWeek: number; // 1 = Monday ... 7 = Sunday (ISO weekday)
  startLocalTime: string; // "HH:mm"
  endLocalTime: string; // "HH:mm"
  ianaTimeZone: string;
  slotDurationMinutes: number;
  bufferMinutes: number;
}

export interface AvailabilityException {
  id: string;
  kind: 'BLOCK' | 'ONE_OFF_OPEN';
  startsAtUtc: string; // ISO UTC
  endsAtUtc: string; // ISO UTC
  reason?: string;
}

export interface BookedInterval {
  startsAtUtc: string;
  endsAtUtc: string;
}

export interface ResolvedSlot {
  startsAtUtc: string;
  endsAtUtc: string;
  durationMinutes: number;
  teacherTimeZone: string;
  dstAdjustment?: 'NONE' | 'NONEXISTENT_SHIFTED' | 'AMBIGUOUS_FIRST_OCCURRENCE' | 'AMBIGUOUS_SECOND_OCCURRENCE';
  source: 'RECURRING' | 'ONE_OFF';
}

export interface FormattedTimeDisplay {
  ianaTimeZone: string;
  zoneAbbr: string;
  displayZone: string;
  localDate: string;
  localTimeRange: string;
  fullLabel: string;
  isoLocalStart: string;
  isoLocalEnd: string;
}

export interface TimeZoneOption {
  iana: string;
  city: string;
  standardAbbr: string;
  dstAbbr?: string;
}

export const COMMON_TIME_ZONES: readonly TimeZoneOption[] = [
  { iana: 'America/Toronto', city: 'Toronto', standardAbbr: 'EST', dstAbbr: 'EDT' },
  { iana: 'America/New_York', city: 'New York', standardAbbr: 'EST', dstAbbr: 'EDT' },
  { iana: 'America/Chicago', city: 'Chicago', standardAbbr: 'CST', dstAbbr: 'CDT' },
  { iana: 'America/Denver', city: 'Denver', standardAbbr: 'MST', dstAbbr: 'MDT' },
  { iana: 'America/Los_Angeles', city: 'Los Angeles', standardAbbr: 'PST', dstAbbr: 'PDT' },
  { iana: 'Asia/Kolkata', city: 'India', standardAbbr: 'IST' },
  { iana: 'Europe/London', city: 'London', standardAbbr: 'GMT', dstAbbr: 'BST' },
  { iana: 'Europe/Paris', city: 'Paris', standardAbbr: 'CET', dstAbbr: 'CEST' },
  { iana: 'Asia/Dubai', city: 'Dubai', standardAbbr: 'GST' },
  { iana: 'Asia/Singapore', city: 'Singapore', standardAbbr: 'SGT' },
  { iana: 'Australia/Sydney', city: 'Sydney', standardAbbr: 'AEST', dstAbbr: 'AEDT' },
  { iana: 'UTC', city: 'Universal', standardAbbr: 'UTC' },
] as const;

const KNOWN_ZONE_ABBRS: Record<string, { std: string; dst?: string; city?: string }> = {
  'Asia/Kolkata': { std: 'IST', city: 'India' },
  'Asia/Calcutta': { std: 'IST', city: 'India' },
  'Asia/Colombo': { std: 'IST', city: 'Sri Lanka' },
  'America/Toronto': { std: 'EST', dst: 'EDT', city: 'Toronto' },
  'America/New_York': { std: 'EST', dst: 'EDT', city: 'New York' },
  'America/Montreal': { std: 'EST', dst: 'EDT', city: 'Montreal' },
  'America/Detroit': { std: 'EST', dst: 'EDT', city: 'Detroit' },
  'America/Chicago': { std: 'CST', dst: 'CDT', city: 'Chicago' },
  'America/Winnipeg': { std: 'CST', dst: 'CDT', city: 'Winnipeg' },
  'America/Denver': { std: 'MST', dst: 'MDT', city: 'Denver' },
  'America/Edmonton': { std: 'MST', dst: 'MDT', city: 'Edmonton' },
  'America/Phoenix': { std: 'MST', city: 'Phoenix' },
  'America/Los_Angeles': { std: 'PST', dst: 'PDT', city: 'Los Angeles' },
  'America/Vancouver': { std: 'PST', dst: 'PDT', city: 'Vancouver' },
  'America/Halifax': { std: 'AST', dst: 'ADT', city: 'Halifax' },
  'America/St_Johns': { std: 'NST', dst: 'NDT', city: "St. John's" },
  'Europe/London': { std: 'GMT', dst: 'BST', city: 'London' },
  'Europe/Dublin': { std: 'GMT', dst: 'IST', city: 'Dublin' },
  'Europe/Paris': { std: 'CET', dst: 'CEST', city: 'Paris' },
  'Europe/Berlin': { std: 'CET', dst: 'CEST', city: 'Berlin' },
  'Asia/Dubai': { std: 'GST', city: 'Dubai' },
  'Asia/Singapore': { std: 'SGT', city: 'Singapore' },
  'Asia/Tokyo': { std: 'JST', city: 'Tokyo' },
  'Asia/Seoul': { std: 'KST', city: 'Seoul' },
  'Asia/Shanghai': { std: 'CST', city: 'Shanghai' },
  'Asia/Hong_Kong': { std: 'HKT', city: 'Hong Kong' },
  'Asia/Karachi': { std: 'PKT', city: 'Pakistan' },
  'Asia/Kathmandu': { std: 'NPT', city: 'Nepal' },
  'Australia/Sydney': { std: 'AEST', dst: 'AEDT', city: 'Sydney' },
  'Australia/Melbourne': { std: 'AEST', dst: 'AEDT', city: 'Melbourne' },
  'Pacific/Auckland': { std: 'NZST', dst: 'NZDT', city: 'Auckland' },
  UTC: { std: 'UTC', city: 'Universal' },
  'Etc/UTC': { std: 'UTC', city: 'Universal' },
};

export function isValidIanaTimeZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/**
 * Returns a clean local abbreviation such as IST, EST, EDT, CST, PST, GMT, BST, UTC.
 * Never returns numeric offset strings like "GMT+5:30" or "UTC+05:30".
 */
export function getLocalTimeZoneAbbr(ianaTimeZone: string, at?: DateTime | string): string {
  const safeZone = isValidIanaTimeZone(ianaTimeZone) ? ianaTimeZone : 'UTC';
  const dt =
    at instanceof DateTime
      ? at.setZone(safeZone)
      : typeof at === 'string'
        ? DateTime.fromISO(at, { zone: 'utc' }).setZone(safeZone)
        : DateTime.now().setZone(safeZone);

  const known = KNOWN_ZONE_ABBRS[safeZone];
  if (known) {
    return dt.isInDST && known.dst ? known.dst : known.std;
  }

  const shortName = dt.offsetNameShort ?? '';
  if (shortName && !/^(GMT|UTC)[+-]/i.test(shortName)) {
    return shortName;
  }

  // Derive standard acronym from long name (e.g., "India Standard Time" -> "IST")
  const longName = dt.offsetNameLong ?? '';
  if (longName && !/^(GMT|UTC)[+-]/i.test(longName)) {
    const acronym = longName
      .split(/\s+/)
      .filter((w) => w.length > 0 && w.toLowerCase() !== 'of')
      .map((w) => w[0].toUpperCase())
      .join('');
    if (acronym.length >= 2 && acronym.length <= 5) {
      return acronym;
    }
  }

  return safeZone.split('/').pop()?.replace(/_/g, ' ') ?? 'UTC';
}

/**
 * Returns a human-friendly local time zone label such as "IST (India)", "EST (Toronto)", "PST (Los Angeles)".
 */
export function formatTimeZoneLabel(ianaTimeZone: string, at?: DateTime | string): string {
  const safeZone = isValidIanaTimeZone(ianaTimeZone) ? ianaTimeZone : 'UTC';
  const abbr = getLocalTimeZoneAbbr(safeZone, at);
  if (safeZone === 'UTC' || safeZone === 'Etc/UTC') return 'UTC';
  const known = KNOWN_ZONE_ABBRS[safeZone];
  const city = known?.city ?? safeZone.split('/').pop()?.replace(/_/g, ' ');
  return city && city.toUpperCase() !== abbr.toUpperCase() ? `${abbr} (${city})` : abbr;
}

/**
 * Resolve a local wall-clock date+time in an IANA timezone into a precise UTC DateTime,
 * explicitly handling DST nonexistent (spring-forward gap) and ambiguous (fall-back overlap) times.
 */
export function resolveLocalDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  ianaTimeZone: string,
  opts?: {
    nonexistentPolicy?: 'shift_forward' | 'skip';
    ambiguousPolicy?: 'first_occurrence' | 'second_occurrence';
  }
): {
  dateTime: DateTime | null;
  dstAdjustment: 'NONE' | 'NONEXISTENT_SHIFTED' | 'AMBIGUOUS_FIRST_OCCURRENCE' | 'AMBIGUOUS_SECOND_OCCURRENCE';
} {
  const nonexistentPolicy = opts?.nonexistentPolicy ?? 'shift_forward';
  const ambiguousPolicy = opts?.ambiguousPolicy ?? 'first_occurrence';

  const dt = DateTime.fromObject(
    { year, month, day, hour, minute, second: 0, millisecond: 0 },
    { zone: ianaTimeZone }
  );

  // Detect spring-forward nonexistent wall time (e.g., America/Toronto 2026-03-08 02:30)
  if (dt.hour !== hour || dt.minute !== minute) {
    if (nonexistentPolicy === 'skip') {
      return { dateTime: null, dstAdjustment: 'NONEXISTENT_SHIFTED' };
    }
    return { dateTime: dt, dstAdjustment: 'NONEXISTENT_SHIFTED' };
  }

  // Detect fall-back ambiguous wall time (e.g., America/Toronto 2026-11-01 01:30)
  const minusOneHour = dt.minus({ hours: 1 }).setZone(ianaTimeZone);
  const plusOneHour = dt.plus({ hours: 1 }).setZone(ianaTimeZone);
  const isSecondOfAmbiguous =
    minusOneHour.year === year &&
    minusOneHour.month === month &&
    minusOneHour.day === day &&
    minusOneHour.hour === hour &&
    minusOneHour.minute === minute;

  const isFirstOfAmbiguous =
    plusOneHour.year === year &&
    plusOneHour.month === month &&
    plusOneHour.day === day &&
    plusOneHour.hour === hour &&
    plusOneHour.minute === minute;

  if (isFirstOfAmbiguous || isSecondOfAmbiguous) {
    const firstDt = isFirstOfAmbiguous ? dt : minusOneHour;
    const secondDt = isFirstOfAmbiguous ? plusOneHour : dt;
    if (ambiguousPolicy === 'second_occurrence') {
      return { dateTime: secondDt, dstAdjustment: 'AMBIGUOUS_SECOND_OCCURRENCE' };
    }
    return { dateTime: firstDt, dstAdjustment: 'AMBIGUOUS_FIRST_OCCURRENCE' };
  }

  return { dateTime: dt, dstAdjustment: 'NONE' };
}

/**
 * Format a UTC booking interval for display in any viewer IANA time zone using clean local abbreviations
 * (e.g., IST, EST, EDT, CST, PST, GMT) without GMT+5:30 / UTC+05:30 numeric offset labels.
 */
export function formatSessionForTimeZone(
  startsAtUtcIso: string,
  endsAtUtcIso: string,
  viewerIanaTimeZone: string
): FormattedTimeDisplay {
  const safeZone = isValidIanaTimeZone(viewerIanaTimeZone) ? viewerIanaTimeZone : 'UTC';
  const start = DateTime.fromISO(startsAtUtcIso, { zone: 'utc' }).setZone(safeZone);
  const end = DateTime.fromISO(endsAtUtcIso, { zone: 'utc' }).setZone(safeZone);

  const zoneAbbr = getLocalTimeZoneAbbr(safeZone, start);
  const displayZone = formatTimeZoneLabel(safeZone, start);
  const localDate = start.toFormat('ccc, LLL d, yyyy');
  const startTimeStr = start.toFormat('h:mm a');
  const endTimeStr = end.toFormat('h:mm a');
  const crossesMidnight = start.toISODate() !== end.toISODate();
  const localTimeRange = crossesMidnight
    ? `${startTimeStr} – ${end.toFormat('ccc LLL d, h:mm a')}`
    : `${startTimeStr} – ${endTimeStr}`;

  return {
    ianaTimeZone: safeZone,
    zoneAbbr,
    displayZone,
    localDate,
    localTimeRange,
    fullLabel: `${localDate}, ${localTimeRange} ${zoneAbbr}`,
    isoLocalStart: start.toISO() ?? startsAtUtcIso,
    isoLocalEnd: end.toISO() ?? endsAtUtcIso,
  };
}

/**
 * Expand a teacher's recurring weekly rules + one-off open slots minus blocks, bookings, and lead time.
 */
export function generateBookableSlots(params: {
  rules: RecurringAvailabilityRule[];
  exceptions: AvailabilityException[];
  existingBookings: BookedInterval[];
  rangeStartUtcIso: string;
  rangeEndUtcIso: string;
  nowUtcIso?: string;
  leadTimeMinutes?: number;
  nonexistentPolicy?: 'shift_forward' | 'skip';
  ambiguousPolicy?: 'first_occurrence' | 'second_occurrence';
}): ResolvedSlot[] {
  const {
    rules,
    exceptions,
    existingBookings,
    rangeStartUtcIso,
    rangeEndUtcIso,
    nowUtcIso = DateTime.utc().toISO()!,
    leadTimeMinutes = 60,
    nonexistentPolicy = 'shift_forward',
    ambiguousPolicy = 'first_occurrence',
  } = params;

  const rangeStart = DateTime.fromISO(rangeStartUtcIso, { zone: 'utc' });
  const rangeEnd = DateTime.fromISO(rangeEndUtcIso, { zone: 'utc' });
  const earliestAllowed = DateTime.fromISO(nowUtcIso, { zone: 'utc' }).plus({
    minutes: leadTimeMinutes,
  });

  const blocks = exceptions
    .filter((e) => e.kind === 'BLOCK')
    .map((e) => ({
      start: DateTime.fromISO(e.startsAtUtc, { zone: 'utc' }),
      end: DateTime.fromISO(e.endsAtUtc, { zone: 'utc' }),
    }));

  const booked = existingBookings.map((b) => ({
    start: DateTime.fromISO(b.startsAtUtc, { zone: 'utc' }),
    end: DateTime.fromISO(b.endsAtUtc, { zone: 'utc' }),
  }));

  const overlapsAny = (
    slotStart: DateTime,
    slotEnd: DateTime,
    intervals: Array<{ start: DateTime; end: DateTime }>
  ) => intervals.some((iv) => slotStart < iv.end && slotEnd > iv.start);

  const candidates: ResolvedSlot[] = [];

  for (const rule of rules) {
    if (!isValidIanaTimeZone(rule.ianaTimeZone)) continue;
    const [startH, startM] = rule.startLocalTime.split(':').map(Number);
    const [endH, endM] = rule.endLocalTime.split(':').map(Number);
    const stepMinutes = rule.slotDurationMinutes + rule.bufferMinutes;
    if (stepMinutes <= 0 || rule.slotDurationMinutes <= 0) continue;

    let cursor = rangeStart.setZone(rule.ianaTimeZone).startOf('day').minus({ days: 1 });
    const limit = rangeEnd.setZone(rule.ianaTimeZone).endOf('day').plus({ days: 1 });

    while (cursor <= limit) {
      if (cursor.weekday === rule.dayOfWeek) {
        const startRes = resolveLocalDateTime(
          cursor.year,
          cursor.month,
          cursor.day,
          startH,
          startM,
          rule.ianaTimeZone,
          { nonexistentPolicy, ambiguousPolicy }
        );
        const endRes = resolveLocalDateTime(
          cursor.year,
          cursor.month,
          cursor.day,
          endH,
          endM,
          rule.ianaTimeZone,
          { nonexistentPolicy, ambiguousPolicy }
        );

        if (startRes.dateTime && endRes.dateTime && endRes.dateTime > startRes.dateTime) {
          let slotStartUtc = startRes.dateTime.toUTC();
          const windowEndUtc = endRes.dateTime.toUTC();
          while (slotStartUtc.plus({ minutes: rule.slotDurationMinutes }) <= windowEndUtc) {
            const slotEndUtc = slotStartUtc.plus({ minutes: rule.slotDurationMinutes });
            if (
              slotStartUtc >= rangeStart &&
              slotEndUtc <= rangeEnd &&
              slotStartUtc >= earliestAllowed &&
              !overlapsAny(slotStartUtc, slotEndUtc, blocks) &&
              !overlapsAny(slotStartUtc, slotEndUtc, booked)
            ) {
              candidates.push({
                startsAtUtc: slotStartUtc.toISO()!,
                endsAtUtc: slotEndUtc.toISO()!,
                durationMinutes: rule.slotDurationMinutes,
                teacherTimeZone: rule.ianaTimeZone,
                dstAdjustment: startRes.dstAdjustment,
                source: 'RECURRING',
              });
            }
            slotStartUtc = slotStartUtc.plus({ minutes: stepMinutes });
          }
        }
      }
      cursor = cursor.plus({ days: 1 });
    }
  }

  for (const ex of exceptions.filter((e) => e.kind === 'ONE_OFF_OPEN')) {
    const slotStartUtc = DateTime.fromISO(ex.startsAtUtc, { zone: 'utc' });
    const slotEndUtc = DateTime.fromISO(ex.endsAtUtc, { zone: 'utc' });
    const durationMinutes = Math.round(slotEndUtc.diff(slotStartUtc, 'minutes').minutes);
    if (
      durationMinutes > 0 &&
      slotStartUtc >= rangeStart &&
      slotEndUtc <= rangeEnd &&
      slotStartUtc >= earliestAllowed &&
      !overlapsAny(slotStartUtc, slotEndUtc, blocks) &&
      !overlapsAny(slotStartUtc, slotEndUtc, booked)
    ) {
      candidates.push({
        startsAtUtc: slotStartUtc.toISO()!,
        endsAtUtc: slotEndUtc.toISO()!,
        durationMinutes,
        teacherTimeZone: rules[0]?.ianaTimeZone ?? 'UTC',
        dstAdjustment: 'NONE',
        source: 'ONE_OFF',
      });
    }
  }

  const seen = new Set<string>();
  return candidates
    .filter((c) => {
      const key = `${c.startsAtUtc}_${c.endsAtUtc}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.startsAtUtc.localeCompare(b.startsAtUtc));
}

/**
 * Generate a standard RFC 5545 .ics calendar invite with UTC instants and clean local timezone labels (IST, EST, PST, etc.).
 */
export function generateCalendarIcs(params: {
  bookingId: string;
  summary: string;
  description: string;
  startsAtUtcIso: string;
  endsAtUtcIso: string;
  viewerTimeZone: string;
  joinDeepLink: string;
  organizerEmail?: string;
}): string {
  const start = DateTime.fromISO(params.startsAtUtcIso, { zone: 'utc' });
  const end = DateTime.fromISO(params.endsAtUtcIso, { zone: 'utc' });
  const now = DateTime.utc();
  const display = formatSessionForTimeZone(
    params.startsAtUtcIso,
    params.endsAtUtcIso,
    params.viewerTimeZone
  );

  const fmtIcs = (dt: DateTime) => dt.toFormat("yyyyMMdd'T'HHmmss'Z'");
  const escapeIcs = (str: string) =>
    str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const fullDesc = `${params.description}\nLocal time: ${display.fullLabel} (${display.displayZone})\nJoin class: ${params.joinDeepLink}`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VALK — Value-Added Learning for Kids//Bookings//EN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:booking-${params.bookingId}@valk.local`,
    `DTSTAMP:${fmtIcs(now)}`,
    `DTSTART:${fmtIcs(start)}`,
    `DTEND:${fmtIcs(end)}`,
    `SUMMARY:${escapeIcs(params.summary)}`,
    `DESCRIPTION:${escapeIcs(fullDesc)}`,
    `URL:${params.joinDeepLink}`,
    `ORGANIZER;CN=VALK:mailto:${params.organizerEmail ?? 'bookings@valk.local'}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
