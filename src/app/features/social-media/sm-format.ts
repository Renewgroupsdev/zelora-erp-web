/** Date / time helpers for the planner: every time is shown in the planner timezone (Asia/Kolkata by default). */
export const smDate = (iso: string | null | undefined, tz = 'Asia/Kolkata', opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string =>
  iso ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, ...opts }).format(new Date(iso)) : '';

export const smTime = (iso: string | null | undefined, tz = 'Asia/Kolkata'): string =>
  iso ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)) : '';

/** YYYY-MM-DD of a moment in the given timezone. */
export const smYmd = (d: Date, tz = 'Asia/Kolkata'): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** HH:mm (24h) of a moment in the given timezone. */
export const smHm = (d: Date, tz = 'Asia/Kolkata'): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

export const smBytes = (n: number): string => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
