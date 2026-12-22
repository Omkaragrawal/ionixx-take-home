import { BigNumber } from 'bignumber.js';
import { DateTime } from 'luxon';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EnvSchema } from 'env';
import { OrderSchemas } from 'schemas/orderSchemas';
import { getExecutionWindow } from 'tools/executionTime';
import { createIds } from 'tools/id';
import { splitOrder } from 'tools/splitOrder';
import type { SplitLineInput } from 'types/tools/splitOrder';

const bn = (value: string): BigNumber => new BigNumber(value);
const line = (isin: string, weight: string, price: string): SplitLineInput => ({
	isin,
	weight: bn(weight),
	price: bn(price),
});
// Does any issue sit exactly at this top-level field?
const hasIssueAt = (
	error: { issues: { path: PropertyKey[] }[] },
	key: string,
): boolean =>
	error.issues.some(
		(issue) => issue.path.length === 1 && issue.path[0] === key,
	);

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('QA schemas and tools (no database)', () => {
	it('QA-05 rejects a weight sum of 99.9999 with the portfolio message', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 50 },
				{ isin: 'US88160R1014', weight: 49.9999 },
			],
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			const issue = result.error.issues.find(
				(i) => i.path.length === 1 && i.path[0] === 'portfolio',
			);
			expect(issue).toBeDefined();
			expect(issue?.message).toBe('Weights must sum to 100');
		}
	});

	it('QA-07 rejects off-tick prices in the schema and accepts a dime', () => {
		const make = (price: number): unknown => ({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100, price }],
		});
		expect(OrderSchemas.createOrder.safeParse(make(0.04)).success).toBe(false);
		expect(OrderSchemas.createOrder.safeParse(make(0.07)).success).toBe(false);
		const dime = OrderSchemas.createOrder.safeParse(make(0.1));
		expect(dime.success).toBe(true);
		if (dime.success) {
			expect(dime.data.portfolio[0].price?.toString()).toBe('0.1');
		}
	});

	it('QA-09 validates the ISIN after trimming', () => {
		const ok = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: '  US0378331005\t', weight: 100 }],
		});
		expect(ok.success).toBe(true);
		if (ok.success) {
			expect(ok.data.portfolio[0].isin).toBe('US0378331005');
		}
		const tooLong = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: `  ${'x'.repeat(51)}  `, weight: 100 }],
		});
		expect(tooLong.success).toBe(false);
	});

	it('QA-12 accepts zero and ten zeros as user id, rejects signs and spaces', () => {
		const ok0 = OrderSchemas.userParams.safeParse({ userId: '0' });
		expect(ok0.success).toBe(true);
		if (ok0.success) {
			expect(ok0.data.userId).toBe('0');
		}
		const okTen = OrderSchemas.userParams.safeParse({ userId: '0000000000' });
		expect(okTen.success).toBe(true);
		if (okTen.success) {
			expect(okTen.data.userId).toBe('0000000000');
		}
		expect(OrderSchemas.userParams.safeParse({ userId: '-1' }).success).toBe(
			false,
		);
		expect(OrderSchemas.userParams.safeParse({ userId: ' 42 ' }).success).toBe(
			false,
		);
	});

	it('QA-22 handles the Friday pre-close blink and Sunday night in the helper', () => {
		const friday = getExecutionWindow(
			DateTime.fromISO('2026-12-11T20:59:59.999Z', { zone: 'utc' }),
		);
		expect(friday.marketOpen).toBe(true);
		expect(friday.executeAt.toJSON()).toBe('2026-12-11T20:59:59.999Z');

		const sunday = getExecutionWindow(
			DateTime.fromISO('2026-12-14T04:59:00.000Z', { zone: 'utc' }),
		);
		expect(sunday.marketOpen).toBe(false);
		expect(sunday.executeAt.toJSON()).toBe('2026-12-14T14:30:00.000Z');
	});

	it('QA-51 returns an empty list for zero ids and one 18-digit id for one', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-08T03:45:00.123Z'));
		expect(createIds(0)).toEqual([]);
		const ids = createIds(1);
		expect(ids).toHaveLength(1);
		expect(typeof ids[0]).toBe('bigint');
		expect(ids[0].toString()).toMatch(/^1796701500123\d{5}$/);
	});

	it('QA-52 truncates whole shares down and keeps tiny quantities plain', () => {
		const whole = splitOrder(bn('299.99'), [line('A', '100', '100')], 0);
		expect(whole.lines[0].quantity.toString()).toBe('2');
		expect(whole.lines[0].amount.toString()).toBe('200');
		expect(whole.uninvestedRemainder.toString()).toBe('99.99');

		const tiny = splitOrder(bn('0.01'), [line('A', '100', '100000')], 8);
		expect(tiny.lines[0].quantity.toString()).toBe('0.0000001');
		expect(tiny.lines[0].amount.toString()).toBe('0.01');
		expect(tiny.uninvestedRemainder.toString()).toBe('0');
	});

	it('QA-53 rejects malformed numbers and padded side or page values', () => {
		const bad = ['.5', '100.', '+100', '-10', '1e-2', ' 50 '];
		for (const value of bad) {
			expect(
				OrderSchemas.createOrder.safeParse({
					side: 'BUY',
					amount: value,
					portfolio: [{ isin: 'US0378331005', weight: 100 }],
				}).success,
			).toBe(false);
			expect(
				OrderSchemas.createOrder.safeParse({
					side: 'BUY',
					amount: '100',
					portfolio: [{ isin: 'US0378331005', weight: value }],
				}).success,
			).toBe(false);
			expect(
				OrderSchemas.createOrder.safeParse({
					side: 'BUY',
					amount: '100',
					portfolio: [{ isin: 'US0378331005', weight: 100, price: value }],
				}).success,
			).toBe(false);
		}
		expect(
			OrderSchemas.createOrder.safeParse({
				side: ' buy ',
				amount: '100',
				portfolio: [{ isin: 'US0378331005', weight: 100 }],
			}).success,
		).toBe(false);
		expect(OrderSchemas.listQuery.safeParse({ limit: ' 20 ' }).success).toBe(
			false,
		);
		expect(OrderSchemas.listQuery.safeParse({ offset: '+0' }).success).toBe(
			false,
		);
	});

	it('QA-54 accepts trailing and leading zeros and normalises them', () => {
		const order = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100.00',
			portfolio: [
				{ isin: 'US0378331005', weight: '100.0000', price: '100.10' },
			],
		});
		expect(order.success).toBe(true);
		if (order.success) {
			expect(order.data.amount.toString()).toBe('100');
			expect(order.data.portfolio[0].weight.toString()).toBe('100');
			expect(order.data.portfolio[0].price?.toString()).toBe('100.1');
		}
		const query = OrderSchemas.listQuery.safeParse({
			limit: '01',
			offset: '00',
		});
		expect(query.success).toBe(true);
		if (query.success) {
			expect(query.data).toEqual({ limit: 1, offset: 0 });
		}
	});

	it('QA-48 takes port boundaries for PORT and PGPORT', () => {
		for (const [value, ok] of [
			['1', true],
			['65535', true],
			['0', false],
			['65536', false],
			['3000.5', false],
		] as const) {
			const result = EnvSchema.safeParse({ PORT: value });
			expect(result.success).toBe(ok);
			if (ok && result.success) {
				expect(result.data.PORT).toBe(Number(value));
			}
		}
		for (const [value, ok] of [
			['1', true],
			['65535', true],
			['0', false],
			['65536', false],
		] as const) {
			const result = EnvSchema.safeParse({ PGPORT: value });
			expect(result.success).toBe(ok);
			if (ok && result.success) {
				expect(result.data.PGPORT).toBe(Number(value));
			}
		}
	});

	it('QA-49 trims env names, checks pg credentials and rejects non-objects', () => {
		const a = EnvSchema.safeParse({
			NODE_ENV: '  Production  ',
			DB_CLIENT: '  PG  ',
			PG_URL: 'postgres://u:p@h:5432/d',
		});
		expect(a.success).toBe(true);
		if (a.success) {
			expect(a.data.NODE_ENV).toBe('production');
			expect(a.data.DB_CLIENT).toBe('pg');
		}

		const b = EnvSchema.safeParse({
			DB_CLIENT: 'pg',
			PGUSER: 'u',
			PGPASSWORD: '',
			PGDATABASE: 'd',
		});
		expect(b.success).toBe(false);
		if (!b.success) {
			expect(hasIssueAt(b.error, 'PGPASSWORD')).toBe(true);
		}

		const c = EnvSchema.safeParse({
			DB_CLIENT: 'pg',
			PGUSER: 'u',
			PGPASSWORD: 'p',
			PGDATABASE: '  ',
		});
		expect(c.success).toBe(false);
		if (!c.success) {
			expect(hasIssueAt(c.error, 'PGDATABASE')).toBe(true);
		}

		expect(EnvSchema.safeParse(null).success).toBe(false);
		expect(EnvSchema.safeParse('string').success).toBe(false);
	});

	it('QA-58 rejects an unknown DB_CLIENT and normalises the known ones', () => {
		const mysql = EnvSchema.safeParse({ DB_CLIENT: 'mysql' });
		expect(mysql.success).toBe(false);
		if (!mysql.success) {
			expect(hasIssueAt(mysql.error, 'DB_CLIENT')).toBe(true);
		}

		const upper = EnvSchema.safeParse({ DB_CLIENT: 'SQLITE' });
		expect(upper.success).toBe(true);
		if (upper.success) {
			expect(upper.data.DB_CLIENT).toBe('sqlite');
		}

		const padded = EnvSchema.safeParse({
			DB_CLIENT: '  pg  ',
			PG_URL: 'postgres://u:p@h:5432/d',
		});
		expect(padded.success).toBe(true);
		if (padded.success) {
			expect(padded.data.DB_CLIENT).toBe('pg');
		}
	});
});
