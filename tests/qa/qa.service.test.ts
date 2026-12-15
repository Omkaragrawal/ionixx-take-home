import { BigNumber } from 'bignumber.js';
import { DateTime } from 'luxon';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { orderRepository } from 'repositories/orderRepository';
import { stockRepository } from 'repositories/stockRepository';
import { orderService } from 'services/orderService';
import { TableName } from 'types/enums/tableName';

const settings = { quantityDecimals: 3, allowInactiveStocks: true };
const now = DateTime.fromISO('2026-12-07T04:30:00.000Z');
const AAPL = 'US0378331005';
const INE = 'INE002A01018';
const INE2 = 'INE009A01021';
const bn = (value: string): BigNumber => new BigNumber(value);

// Returns the rejection as an AppError; rethrows anything else so it is not hidden.
const appErrorOf = async (action: Promise<unknown>): Promise<AppError> => {
	try {
		await action;
	} catch (error) {
		if (error instanceof AppError) {
			return error;
		}
		throw error;
	}
	throw new Error('expected the call to reject');
};

describe('QA order service (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.ORDERS).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('QA-36 runs two overlapping orders and keeps stocks and users separate', async () => {
		const [a, b] = await Promise.all([
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: bn('100'),
					portfolio: [
						{ isin: AAPL, weight: bn('50') },
						{ isin: INE, weight: bn('50') },
					],
				},
				settings,
				now,
			),
			orderService.placeOrder(
				'99',
				{
					side: 'BUY',
					amount: bn('200'),
					portfolio: [
						{ isin: INE, weight: bn('50') },
						{ isin: INE2, weight: bn('50') },
					],
				},
				settings,
				now,
			),
		]);
		expect(a.orderId).not.toBe(b.orderId);

		const ine = await stockRepository.findByIsins(db, [INE]);
		expect(ine).toHaveLength(1);
		const ine2 = await stockRepository.findByIsins(db, [INE2]);
		expect(ine2).toHaveLength(1);
		expect(ine2[0].created_by_user_id).toBe('99');

		expect(
			await orderService.listOrders('42', { limit: 20, offset: 0 }),
		).toHaveLength(1);
		expect(
			await orderService.listOrders('99', { limit: 20, offset: 0 }),
		).toHaveLength(1);
	});

	it('QA-47 fails safely with a 500 when a stored date is unreadable', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: bn('100'),
				portfolio: [{ isin: AAPL, weight: bn('100') }],
			},
			settings,
			now,
		);
		const id = BigInt(created.orderId);
		const real = await orderRepository.findById(db, id);
		if (real === undefined) {
			throw new Error('order not found');
		}
		vi.spyOn(orderRepository, 'findById').mockResolvedValue({
			...real,
			created_at: 'not-a-timestamp',
		});
		const err = await appErrorOf(orderService.getOrder('42', id));
		expect(err.status).toBe(500);
		expect(err.title).toBe('Internal Server Error');
		expect(err.code).toBe('OS-0000-1003-0000-000');
	});
});
