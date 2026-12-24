import { expect, test } from 'vitest';
import { guide } from '../src/ui/guide.ts';

const to = { lat: 22.381234567, lng: 114.187 };
const phone = (userAgent: string, maxTouchPoints = 5) => ({ userAgent, maxTouchPoints });

test("opens the phone's own map app with the way on foot", () => {
  expect(guide(to, null, phone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'))).toBe('https://maps.apple.com/?daddr=22.38123%2C114.18700&dirflg=w');
  expect(guide(to, null, phone('Mozilla/5.0 (Linux; Android 15; Pixel 9)'))).toBe('https://www.google.com/maps/dir/?api=1&destination=22.38123%2C114.18700&travelmode=walking');
});

test('tells an iPad from a Mac, which it claims to be', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  expect(guide(to, null, phone(mac, 5))).toContain('maps.apple.com');
  expect(guide(to, null, phone(mac, 0))).toContain('google.com');
});

test('starts from the place typed in, if there is one', () => {
  const from = { lat: 22.3, lng: 114.1 };
  expect(guide(to, from, phone('iPhone'))).toContain('saddr=22.30000%2C114.10000');
  expect(guide(to, from, phone('Android'))).toContain('origin=22.30000%2C114.10000');
});
