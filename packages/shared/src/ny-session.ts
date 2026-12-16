/** NYSE core hours are a reference window, independent of Papertrade settlement.
 * Published holiday calendar https://www.nyse.com/trade/hours-calendars */
const closed = new Set([
  "2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25","2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25",
  "2027-01-01","2027-01-18","2027-02-15","2027-03-26","2027-05-31","2027-06-18","2027-07-05","2027-09-06","2027-11-25","2027-12-24",
  "2028-01-17","2028-02-21","2028-04-14","2028-05-29","2028-06-19","2028-07-04","2028-09-04","2028-11-23","2028-12-25",
]);
const early = new Set(["2026-11-27","2026-12-24","2027-11-26","2028-07-03","2028-11-24"]);
const zone = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function localParts(time: number) {
  const parts = zone.formatToParts(time);
  const value = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return {
    date: Date.UTC(value("year"), value("month") - 1, value("day")),
    minutes: value("hour") * 60 + value("minute"),
  };
}

function session(date: number) {
  const day = new Date(date);
  const key = day.toISOString().slice(0, 10);
  if ([0, 6].includes(day.getUTCDay()) || closed.has(key)) return null;
  // Resolve the offset on the target date, including across a DST weekend.
  const reference = date + 16 * 3_600_000;
  const open = reference + (570 - localParts(reference).minutes) * 60_000;
  return { open, close: open + (early.has(key) ? 210 : 390) * 60_000 };
}

export function nySession(now: number) {
  const { date, minutes } = localParts(now);
  const today = session(date);
  const isOpen = !!today && now >= today.open && now < today.close;
  let last = today && now >= today.open ? today : null;
  let next = today && now < today.open ? today : null;
  for (let i = 1; !last; i++) last = session(date - i * 86_400_000);
  for (let i = 1; !next; i++) next = session(date + i * 86_400_000);
  return { last, next, today, isOpen, minutes, weekday: new Date(date).getUTCDay() };
}
