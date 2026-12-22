import { clock } from './audit-meta';

describe('clock', () => {
  it('reads the time from the friendly and the older display formats', () => {
    expect(clock('Today, 03:45 PM')).toBe('03:45 PM');
    expect(clock('20 Dec 2026, 09:30 AM')).toBe('09:30 AM');
    expect(clock('22 Dec 2026, 03:45:12 pm')).toBe('03:45 PM');
  });
});
