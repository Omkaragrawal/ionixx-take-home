import { DateTime } from 'luxon';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createOrderId } from 'tools/orderId';

// Named BigInt() calls, not `n` literals: the tsconfig target is ES2017, which
// rejects bigint literal syntax (TS2737). The int64 max is passed as a string
// so it is not rounded through a float first.
const SUFFIX_SCALE = BigInt(100000);
const INT64_MAX = BigInt('9223372036854775807');

describe('createOrderId', () => {
	describe('with the clock pinned', () => {
		afterEach(() => {
			vi.useRealTimers();
		});

		it('T2-01 returns a bigint of the pinned epoch ms plus 5 random digits', () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-12-08T03:45:00.123Z'));
			const id = createOrderId();
			expect(typeof id).toBe('bigint');
			expect(id.toString()).toMatch(/^1796701500123\d{5}$/);
		});

		it('T2-02 encodes the exact instant, readable back in UTC or IST', () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-12-08T03:45:00.123Z'));
			const id = createOrderId();
			const dt = DateTime.fromMillis(Number(id / SUFFIX_SCALE));
			expect(dt.toUTC().toISO()).toBe('2026-12-08T03:45:00.123Z');
			expect(dt.setZone('Asia/Kolkata').toISO()).toBe(
				'2026-12-08T09:15:00.123+05:30',
			);
		});

		it('T2-03 varies the last 5 digits for IDs made in the same millisecond', () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-12-08T03:45:00.123Z'));
			const ids = new Set(Array.from({ length: 10 }, () => createOrderId()));
			expect(ids.size).toBeGreaterThanOrEqual(2);
		});

		it('T2-04 builds the ID used by later order tests', () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-12-07T04:30:00.000Z'));
			expect(createOrderId().toString()).toMatch(/^1796617800000\d{5}$/);
		});
	});

	describe('with the real clock', () => {
		it('T2-05 reads the current time itself', () => {
			const before = Date.now();
			const id = createOrderId();
			const after = Date.now();
			const t = Number(id / SUFFIX_SCALE);
			expect(before).toBeLessThanOrEqual(t);
			expect(t).toBeLessThanOrEqual(after);
		});

		it('T2-06 always produces an 18-digit bigint within the int64 range', () => {
			const ids = Array.from({ length: 1000 }, () => createOrderId());
			for (const id of ids) {
				expect(typeof id).toBe('bigint');
				expect(id.toString()).toMatch(/^\d{18}$/);
				expect(id <= INT64_MAX).toBe(true);
			}
		});
	});
});
