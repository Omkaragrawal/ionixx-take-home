import { describe, expect, it } from 'vitest';

import { OrderSchemas } from 'schemas/orderSchemas';

describe('OrderSchemas.createOrder', () => {
	it('T4-07: accepts a good order and normalises side and isin', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'buy',
			amount: '100',
			portfolio: [
				{ isin: ' us0378331005 ', weight: 60, price: 2450.05 },
				{ isin: 'US88160R1014', weight: '40' },
			],
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.side).toBe('BUY');
			expect(result.data.amount.toString()).toBe('100');
			expect(result.data.portfolio[0].isin).toBe('US0378331005');
			expect(result.data.portfolio[0].price?.toString()).toBe('2450.05');
			expect(result.data.portfolio[1].price).toBeUndefined();
		}
	});

	it('T4-08: rejects a float-noise amount instead of rounding it', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: 0.30000000000000004,
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-09: rejects a zero amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: 0,
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-10: rejects a negative amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: -5,
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-11: rejects a non-numeric amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: 'abc',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-12: rejects an amount one penny over the trillion limit', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '1000000000000.01',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-13: accepts the maximum amount of exactly one trillion', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '1000000000000',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.amount.toString()).toBe('1000000000000');
		}
	});

	it('T4-14: rejects a price that is not a multiple of 0.05', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100, price: 2450.03 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-15: rejects a zero price', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100, price: 0 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-16: accepts three 4dp weights summing to exactly 100', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 33.3333 },
				{ isin: 'US88160R1014', weight: 33.3333 },
				{ isin: 'US5949181045', weight: 33.3334 },
			],
		});
		expect(result.success).toBe(true);
	});

	it('T4-17: rejects weights summing to 99.99', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 33.33 },
				{ isin: 'US88160R1014', weight: 33.33 },
				{ isin: 'US5949181045', weight: 33.33 },
			],
		});
		expect(result.success).toBe(false);
	});

	it('T4-18: rejects a weight with 5 decimal places', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 12.34567 },
				{ isin: 'US88160R1014', weight: 87.65433 },
			],
		});
		expect(result.success).toBe(false);
	});

	it('T4-19: rejects a duplicate isin and points at the second copy', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'us5949181045', weight: 50 },
				{ isin: 'US5949181045 ', weight: 50 },
			],
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(
				result.error.issues.some(
					(issue) =>
						issue.path.length === 3 &&
						issue.path[0] === 'portfolio' &&
						issue.path[1] === 1 &&
						issue.path[2] === 'isin',
				),
			).toBe(true);
		}
	});

	it('T4-20: rejects an empty portfolio', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [],
		});
		expect(result.success).toBe(false);
	});

	it('T4-21: rejects a 51-character isin', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'A'.repeat(51), weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-22: rejects a HOLD side', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'HOLD',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-36: accepts a lowercase sell with 2dp amount and 5-cent price', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'sell',
			amount: 123.45,
			portfolio: [{ isin: 'US0378331005', weight: 100, price: '0.05' }],
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.side).toBe('SELL');
			expect(result.data.amount.toString()).toBe('123.45');
			expect(result.data.portfolio[0].price?.toString()).toBe('0.05');
		}
	});

	it('T4-37: accepts the smallest 2dp amount of 0.01', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '0.01',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.amount.toString()).toBe('0.01');
		}
	});

	it('T4-38: rejects an amount with 3 decimal places', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '0.001',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-39: rejects an Infinity amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: Infinity,
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-40: rejects a NaN amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: Number.NaN,
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-41: rejects an empty-string amount', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '',
			portfolio: [{ isin: 'US0378331005', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-42: accepts the tiniest 4dp weight of 0.0001 with 99.9999', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 0.0001 },
				{ isin: 'US88160R1014', weight: 99.9999 },
			],
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.portfolio[0].weight.toString()).toBe('0.0001');
			expect(result.data.portfolio[1].weight.toString()).toBe('99.9999');
		}
	});

	it('T4-43: rejects a zero weight', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 0 },
				{ isin: 'US88160R1014', weight: 100 },
			],
		});
		expect(result.success).toBe(false);
	});

	it('T4-44: rejects a single weight above 100', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100.0001 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-45: rejects weights summing to more than 100', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 50 },
				{ isin: 'US88160R1014', weight: 50.0001 },
			],
		});
		expect(result.success).toBe(false);
	});

	it('T4-46: rejects a negative price', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'US0378331005', weight: 100, price: -0.05 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-47: rejects a float-noise price', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'US0378331005', weight: 100, price: 0.30000000000000004 },
			],
		});
		expect(result.success).toBe(false);
	});

	it('T4-48: rejects a 50-character ISIN', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'A'.repeat(50), weight: 100 }],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{
				code: 'custom',
				path: ['portfolio', 0, 'isin'],
				message: 'Invalid ISIN',
			},
		]);
	});

	it('T4-49: rejects a whitespace-only isin', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: '   ', weight: 100 }],
		});
		expect(result.success).toBe(false);
	});

	it('T4-50: rejects a duplicate isin with a gap and points at the later copy', () => {
		const result = OrderSchemas.createOrder.safeParse({
			side: 'BUY',
			amount: '100',
			portfolio: [
				{ isin: 'us5949181045', weight: 30 },
				{ isin: 'US02079K3059', weight: 40 },
				{ isin: ' us5949181045 ', weight: 30 },
			],
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(
				result.error.issues.some(
					(issue) =>
						issue.path.length === 3 &&
						issue.path[0] === 'portfolio' &&
						issue.path[1] === 2 &&
						issue.path[2] === 'isin',
				),
			).toBe(true);
		}
	});

	it('T4-62: rejects coded amounts that are not plain decimals', () => {
		for (const amount of ['0x10', '1e2', ' 100 ']) {
			const result = OrderSchemas.createOrder.safeParse({
				side: 'BUY',
				amount,
				portfolio: [{ isin: 'US0378331005', weight: 100 }],
			});
			expect(result.success).toBe(false);
		}
	});
});

describe('OrderSchemas ISIN and strict field validation', () => {
	const appleLine = { isin: 'US0378331005', weight: 100 };
	const order = { side: 'BUY', amount: '100', portfolio: [appleLine] };

	it('T12-08 rejects script-like input at the ISIN field', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [{ ...appleLine, isin: '<script>alert(1)</script>' }],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{
				code: 'custom',
				path: ['portfolio', 0, 'isin'],
				message: 'Invalid ISIN',
			},
		]);
	});

	it('T12-09 rejects an unknown order field', () => {
		const result = OrderSchemas.createOrder.safeParse({ ...order, extra: 1 });
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: [], keys: ['extra'] },
		]);
	});

	it('T12-10 rejects an unknown quantity field on a line', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [{ ...appleLine, qty: 5 }],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: ['portfolio', 0], keys: ['qty'] },
		]);
	});

	it('T12-11 rejects an unknown query key and accepts limit', () => {
		const unknownKey = OrderSchemas.listQuery.safeParse({ foo: '1' });
		expect(unknownKey.success).toBe(false);
		expect(unknownKey.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: [], keys: ['foo'] },
		]);
		expect(OrderSchemas.listQuery.safeParse({ limit: '5' })).toEqual({
			success: true,
			data: { limit: 5, offset: 0 },
		});
	});

	it('T12-12 still rejects an off-tick price with a valid ISIN', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [{ ...appleLine, price: 2450.03 }],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{
				code: 'custom',
				path: ['portfolio', 0, 'price'],
				message: 'Must be a multiple of the tick size',
			},
		]);
	});

	it('T12-20 trims and uppercases a valid foreign ISIN', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [{ ...appleLine, isin: '  de0007164600\t' }],
		});
		expect(result.success).toBe(true);
		expect(result.data?.portfolio[0].isin).toBe('DE0007164600');
	});

	it('T12-21 reports Invalid ISIN for empty or whitespace-only input', () => {
		for (const isin of ['', '   ']) {
			const result = OrderSchemas.createOrder.safeParse({
				...order,
				portfolio: [{ ...appleLine, isin }],
			});
			expect(result.success).toBe(false);
			expect(result.error?.issues).toMatchObject([
				{
					code: 'custom',
					path: ['portfolio', 0, 'isin'],
					message: 'Invalid ISIN',
				},
			]);
		}
	});

	it('T12-22 rejects a 50-character ISIN and SQL-looking text', () => {
		for (const isin of ['A'.repeat(50), "X'; DROP TABLE orders;--"]) {
			const result = OrderSchemas.createOrder.safeParse({
				...order,
				portfolio: [{ ...appleLine, isin }],
			});
			expect(result.success).toBe(false);
			expect(result.error?.issues).toMatchObject([
				{
					code: 'custom',
					path: ['portfolio', 0, 'isin'],
					message: 'Invalid ISIN',
				},
			]);
		}
	});

	it('T12-23 points to the wrong check digit on the second line', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [
				{ isin: 'US0378331005', weight: 50 },
				{ isin: 'US88160R1015', weight: 50 },
			],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{
				code: 'custom',
				path: ['portfolio', 1, 'isin'],
				message: 'Invalid ISIN',
			},
		]);
	});

	it('T12-24 points to an unknown key on the second line', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [
				{ isin: 'US0378331005', weight: 50 },
				{ isin: 'US88160R1014', weight: 50, symbol: 'TSLA' },
			],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: ['portfolio', 1], keys: ['symbol'] },
		]);
	});

	it('T12-25 still rejects duplicate ISINs after normalization', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [
				{ isin: 'us0378331005', weight: 50 },
				{ isin: ' US0378331005 ', weight: 50 },
			],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{
				code: 'custom',
				path: ['portfolio', 1, 'isin'],
				message: 'Duplicate ISIN in portfolio',
			},
		]);
	});

	it('T12-26 reports both unknown top-level ID fields', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			userId: '99',
			orderId: '1',
			amount: 100,
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: [], keys: ['userId', 'orderId'] },
		]);
	});

	it('T12-27 preserves blank defaults and explicit pagination', () => {
		expect(OrderSchemas.listQuery.safeParse({ limit: '', offset: '' })).toEqual(
			{ success: true, data: { limit: 20, offset: 0 } },
		);
		expect(
			OrderSchemas.listQuery.safeParse({ limit: '10', offset: '20' }),
		).toEqual({ success: true, data: { limit: 10, offset: 20 } });
	});

	it('T12-28 rejects an unknown sort key alongside a valid limit', () => {
		const result = OrderSchemas.listQuery.safeParse({
			limit: '10',
			sort: 'desc',
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues).toMatchObject([
			{ code: 'unrecognized_keys', path: [], keys: ['sort'] },
		]);
	});

	it('T12-39 reports both an invalid ISIN and an unknown line key', () => {
		const result = OrderSchemas.createOrder.safeParse({
			...order,
			portfolio: [{ isin: 'US0378331006', weight: 100, qty: 5 }],
		});

		expect(result.success).toBe(false);
		expect(result.error?.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: 'custom',
					path: ['portfolio', 0, 'isin'],
					message: 'Invalid ISIN',
				}),
				expect.objectContaining({
					code: 'unrecognized_keys',
					path: ['portfolio', 0],
					keys: ['qty'],
				}),
			]),
		);
	});
});

describe('OrderSchemas.userParams', () => {
	it('T4-23: accepts a zero-padded user id and keeps it as typed', () => {
		const result = OrderSchemas.userParams.safeParse({ userId: '0042' });
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.userId).toBe('0042');
		}
	});

	it('T4-24: rejects an 11-digit user id', () => {
		const result = OrderSchemas.userParams.safeParse({ userId: '12345678901' });
		expect(result.success).toBe(false);
	});

	it('T4-25: rejects a user id with a letter', () => {
		const result = OrderSchemas.userParams.safeParse({ userId: '12a' });
		expect(result.success).toBe(false);
	});

	it('T4-51: accepts the shortest and longest valid user ids', () => {
		const shortest = OrderSchemas.userParams.safeParse({ userId: '1' });
		const longest = OrderSchemas.userParams.safeParse({ userId: '1234567890' });
		expect(shortest.success).toBe(true);
		if (shortest.success) {
			expect(shortest.data.userId).toBe('1');
		}
		expect(longest.success).toBe(true);
		if (longest.success) {
			expect(longest.data.userId).toBe('1234567890');
		}
	});

	it('T4-52: rejects an empty user id', () => {
		const result = OrderSchemas.userParams.safeParse({ userId: '' });
		expect(result.success).toBe(false);
	});
});

describe('OrderSchemas.orderParams', () => {
	it('T4-26: accepts an 18-digit order id and parses it to a bigint', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: '0042',
			orderId: '179670150012300001',
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.orderId).toBe(BigInt('179670150012300001'));
		}
	});

	it('T4-27: rejects a 17-digit order id', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: '0042',
			orderId: '17967015001230000',
		});
		expect(result.success).toBe(false);
	});

	it('T4-28: rejects a 19-digit order id', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: '0042',
			orderId: '1796701500123000012',
		});
		expect(result.success).toBe(false);
	});

	it('T4-29: rejects an 18-character order id with a letter', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: '0042',
			orderId: '17967015001230000a',
		});
		expect(result.success).toBe(false);
	});

	it('T4-53: accepts the all-nines 18-digit order id without rounding', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: '0042',
			orderId: '999999999999999999',
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.orderId).toBe(BigInt('999999999999999999'));
		}
	});

	it('T4-54: rejects a valid order id when the user id has letters', () => {
		const result = OrderSchemas.orderParams.safeParse({
			userId: 'bad',
			orderId: '179670150012300001',
		});
		expect(result.success).toBe(false);
	});
});

describe('OrderSchemas.listQuery', () => {
	it('T4-30: fills in the defaults for an empty query', () => {
		const result = OrderSchemas.listQuery.safeParse({});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data).toEqual({ limit: 20, offset: 0 });
		}
	});

	it('T4-31: rejects a limit of 101', () => {
		const result = OrderSchemas.listQuery.safeParse({ limit: '101' });
		expect(result.success).toBe(false);
	});

	it('T4-55: accepts the smallest and largest page sizes as strings', () => {
		const smallest = OrderSchemas.listQuery.safeParse({
			limit: '1',
			offset: '0',
		});
		const largest = OrderSchemas.listQuery.safeParse({
			limit: '100',
			offset: '50',
		});
		expect(smallest.success).toBe(true);
		if (smallest.success) {
			expect(smallest.data).toEqual({ limit: 1, offset: 0 });
		}
		expect(largest.success).toBe(true);
		if (largest.success) {
			expect(largest.data).toEqual({ limit: 100, offset: 50 });
		}
	});

	it('T4-56: fills only the missing default when one side is given', () => {
		const onlyLimit = OrderSchemas.listQuery.safeParse({ limit: '10' });
		const onlyOffset = OrderSchemas.listQuery.safeParse({ offset: '25' });
		expect(onlyLimit.success).toBe(true);
		if (onlyLimit.success) {
			expect(onlyLimit.data).toEqual({ limit: 10, offset: 0 });
		}
		expect(onlyOffset.success).toBe(true);
		if (onlyOffset.success) {
			expect(onlyOffset.data).toEqual({ limit: 20, offset: 25 });
		}
	});

	it('T4-57: rejects a limit of 0', () => {
		const result = OrderSchemas.listQuery.safeParse({ limit: '0' });
		expect(result.success).toBe(false);
	});

	it('T4-58: rejects a negative offset', () => {
		const result = OrderSchemas.listQuery.safeParse({ offset: '-1' });
		expect(result.success).toBe(false);
	});

	it('T4-59: rejects fractional limit and offset', () => {
		expect(OrderSchemas.listQuery.safeParse({ limit: '10.5' }).success).toBe(
			false,
		);
		expect(OrderSchemas.listQuery.safeParse({ offset: '1.5' }).success).toBe(
			false,
		);
	});

	it('T4-60: rejects non-numeric limit and offset', () => {
		expect(OrderSchemas.listQuery.safeParse({ limit: 'abc' }).success).toBe(
			false,
		);
		expect(OrderSchemas.listQuery.safeParse({ offset: 'abc' }).success).toBe(
			false,
		);
	});

	it('T4-61: treats a blank limit and offset as unset defaults', () => {
		const result = OrderSchemas.listQuery.safeParse({ limit: '', offset: '' });
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data).toEqual({ limit: 20, offset: 0 });
		}
	});

	it('T4-64: rejects a limit or offset with a hidden fractional part', () => {
		expect(
			OrderSchemas.listQuery.safeParse({ limit: '1.00000000000000001' })
				.success,
		).toBe(false);
		expect(
			OrderSchemas.listQuery.safeParse({ offset: '1.00000000000000001' })
				.success,
		).toBe(false);
	});
});
