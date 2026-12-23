// "Today" for the shop: the calendar day in Minnesota (Central time, summer
// and winter), as YYYY-MM-DD. The one place the server works out what day it
// is; never take the first ten characters of an ISO time for that, which is
// already tomorrow every evening.
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });

export function centralDay(now: number): string {
  return DAY.format(new Date(now));
}
