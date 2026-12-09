/**
 * The office's own clock, in words, for text typed to Michael and the team
 * (owner, 2026-12-08). Message ids and created_at are UTC, so from 6 pm in
 * Austin every id a member is woken with already carries tomorrow's date, and
 * the only local date it has is the one Claude Code states when the day
 * starts. On 2026-12-08 at 9:33 pm Michael read "2026-12-09T03-33..." in his
 * wake, took that as today, and put "send the time today, Wed 9 Dec" on Needs
 * you a day early, though the owner had promised it for tomorrow. Local time
 * of the machine the office runs on, the same clock Claude Code's date uses.
 * Pure, so tests load it directly.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue 8 Dec 2026, 9:33 pm" in the office's local time. */
export function officeTime(at: number | Date = Date.now()): string {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return 'unknown';
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

/** The sentence that goes with ids: what time it is here, and that ids are UTC. */
export function officeTimeNote(at: number | Date = Date.now()): string {
  return `Office time is ${officeTime(at)}; times in ids are UTC, so go by office time for today and tomorrow.`;
}

const NOTE_RE = /Office time is [^;\n]{1,40}; times in ids are UTC, so go by office time for today and tomorrow\./g;

/** The text with its office time note set to `at`. A nudge or a work order is
 *  queued when it is made and typed only when its member is free, which can be
 *  minutes later at office open or the next day after a closed evening (the
 *  queue is kept across reloads), so the time is filled in again as it is
 *  typed. Text without the note comes back unchanged. */
export function freshOfficeTime(text: string, at: number | Date = Date.now()): string {
  return text.replace(NOTE_RE, () => officeTimeNote(at));
}
