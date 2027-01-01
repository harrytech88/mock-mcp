import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as f from '../../src/lib/format';

test('initials', () => {
  assert.equal(f.initials('Alex Chen'), 'AC');
  assert.equal(f.initials('Đặng Văn Ý'), 'ĐÝ');
  assert.equal(f.initials('alex'), 'AL');
  assert.equal(f.initials(''), '?');
  assert.equal(f.initials('!!!'), '?');
});

test('fmtBytes switches unit at 1024', () => {
  assert.deepEqual([0, 1023, 1024, 20480, 1572864].map((n) => f.fmtBytes(n)), ['0 B', '1023 B', '1.0 KB', '20 KB', '1.5 MB']);
});

test('fmtMoney', () => {
  assert.deepEqual([null, 999, 12345, 2_500_000].map((n) => f.fmtMoney(n)), ['$0', '$999', '$12,345', '$2.50M']);
});

test('fmtDuration', () => {
  const d = (end: string) => f.fmtDuration('2026-01-01T09:00:00Z', `2026-01-01T${end}:00Z`);
  assert.deepEqual([d('09:30'), d('10:00'), d('10:45'), d('08:00')], ['30 min', '1h', '1h 45m', '0 min']);
});

test('fmtRelative handles past, future and invalid values', () => {
  const at = (ms: number) => f.fmtRelative(new Date(Date.now() + ms).toISOString());
  assert.equal(at(-5_000), 'just now');
  assert.equal(at(-5.5 * 60_000), '5m ago');
  assert.equal(at(3.5 * 3_600_000), 'in 3h');
  assert.equal(at(-2.5 * 86_400_000), '2d ago');
  assert.equal(f.fmtRelative('nope'), '—');
});

describe('calendar helpers', () => {
  test('monthGrid is 42 consecutive days starting on a Monday', () => {
    // February 2027 starts on a Monday; August 2027 starts on a Sunday.
    assert.equal(f.ymd(f.monthGrid(2027, 1)[0]), '2027-02-01');
    const grid = f.monthGrid(2027, 7);
    assert.equal(f.ymd(grid[0]), '2027-07-26');
    assert.equal(new Set(grid.map(f.ymd)).size, 42);
  });
  test('addDays crosses month boundaries without mutating its input', () => {
    const d = new Date(2026, 11, 31);
    assert.equal(f.ymd(f.addDays(d, 1)), '2027-01-01');
    assert.equal(f.ymd(d), '2026-12-31');
  });
  test('nextHalfHour always moves forward', () => {
    const at = (h: number, m: number) => f.toLocalInput(f.nextHalfHour(new Date(2026, 0, 1, h, m, 20)));
    assert.deepEqual([at(9, 1), at(9, 30), at(23, 45)], ['2026-01-01T09:30', '2026-01-01T10:00', '2026-01-02T00:00']);
  });
});
