const londonClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
});

export function londonTime(now = new Date()) {
  const { year, month, day, hour } = Object.fromEntries(londonClock.formatToParts(now).map((part) => [part.type, part.value]));
  return { date: `${year}-${month}-${day}`, hour: Number(hour) };
}
