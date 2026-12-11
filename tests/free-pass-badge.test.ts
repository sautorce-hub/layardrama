import test from 'node:test';
import assert from 'node:assert/strict';

import { formatFreePassCountdown } from '../src/utils/freePassCountdown.ts';

test('formatFreePassCountdown: JJ:MM:DD dalam 24 jam', () => {
  assert.equal(formatFreePassCountdown(23 * 3600_000 + 45 * 60_000 + 12_000, 'id'), '23:45:12');
  assert.equal(formatFreePassCountdown(59_000, 'en'), '00:00:59');
  assert.equal(formatFreePassCountdown(0, 'id'), '00:00:00');
  assert.equal(formatFreePassCountdown(-5_000, 'en'), '00:00:00');
  assert.equal(formatFreePassCountdown(3_600_000, 'id'), '01:00:00');
});

test('formatFreePassCountdown: sisa >= 24 jam tampilkan hari', () => {
  assert.equal(formatFreePassCountdown(25 * 3600_000, 'id'), '1 hari 01:00:00');
  assert.equal(formatFreePassCountdown(25 * 3600_000, 'en'), '1 day 01:00:00');
  assert.equal(formatFreePassCountdown(49 * 3600_000 + 30 * 60_000, 'en'), '2 days 01:30:00');
  assert.equal(formatFreePassCountdown(49 * 3600_000, 'id'), '2 hari 01:00:00');
});
