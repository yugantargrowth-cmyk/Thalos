/**
 * India Standard Time (Asia/Kolkata, UTC+05:30) date utilities.
 *
 * All THALOS business-day boundaries (daily briefs, follow-up due dates,
 * overdue invoice checks, monthly finance rollups, worker cron schedules)
 * must use Asia/Kolkata regardless of the host OS or container timezone.
 */

export const BUSINESS_TIMEZONE = 'Asia/Kolkata';

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Returns the calendar date (YYYY-MM-DD) in Asia/Kolkata.
 */
export function getIstDate(now: Date = new Date()): string {
  return IST_DATE_FORMATTER.format(now);
}

/**
 * Returns the first day of the current month (YYYY-MM-01) in Asia/Kolkata.
 */
export function getIstMonthStart(now: Date = new Date()): string {
  const today = getIstDate(now);
  return `${today.slice(0, 7)}-01`;
}

/**
 * Returns the current HH:MM:SS time string in Asia/Kolkata.
 */
export function getIstTime(now: Date = new Date()): string {
  return IST_TIME_FORMATTER.format(now);
}

/**
 * Adds a signed number of calendar days to an IST date (YYYY-MM-DD).
 */
export function addIstDays(days: number, now: Date = new Date()): string {
  const istDate = getIstDate(now);
  const [year, month, day] = istDate.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  utcMidday.setUTCDate(utcMidday.getUTCDate() + days);
  return utcMidday.toISOString().slice(0, 10);
}
