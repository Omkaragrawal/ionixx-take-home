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
import { ErrorCodes } from 'errors/errorCodes';
import { orderLineRepository } from 'repositories/orderLineRepository';
import { orderRepository } from 'repositories/orderRepository';
import { stockRepository } from 'repositories/stockRepository';
import { orderService } from 'services/orderService';
import { TableName } from 'types/enums/tableName';
import type { OrderLineResponse, OrderResponse } from 'types/services/order';

const settings = { quantityDecimals: 3, allowInactiveStocks: true };
const now = DateTime.fromISO('2026-12-07T15:00:00.000Z');
const AAPL = 'US0378331005';
const TSLA = 'US88160R1014';
const INE = 'INE002A01018';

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

// Lines come back in id order, not portfolio order, so pick by isin.
const lineOf = (order: OrderResponse, isin: string): OrderLineResponse => {
	const line = order.lines.find((item) => item.isin === isin);
	if (line === undefined) {
		throw new Error(`no line for ${isin}`);
	}
	return line;
};

const stockId = async (isin: string): Promise<bigint> => {
	const rows = await stockRepository.findByIsins(db, [isin]);
	if (rows.length === 0) {
		throw new Error(`stock ${isin} not found`);
	}
	return rows[0].id;
};

const setInactive = async (isin: string): Promise<void> => {
	await db(TableName.STOCKS).where('isin', isin).update({ is_active: false });
};

describe('order service (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Reset between tests. Delete children before parents, then re-seed so the two
	// seeded stocks are back with their fixed ids, active and at price 100.
	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.ORDERS).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('T8-01 splits an open-market order into exact shares with no remainder', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('60') },
					{ isin: TSLA, weight: new BigNumber('40') },
				],
			},
			settings,
			now,
		);
		expect(res.orderId).toMatch(/^\d{18}$/);
		expect(res.userId).toBe('42');
		expect(res.side).toBe('BUY');
		expect(res.amount).toBe('100');
		expect(res.uninvestedRemainder).toBe('0');
		expect(res.quantityPrecision).toBe(3);
		expect(res.marketOpen).toBe(true);
		expect(res.executeAt).toBe('2026-12-07T15:00:00.000Z');
		expect(res.createdAt).toBe('2026-12-07T15:00:00.000Z');
		expect(res.lines).toHaveLength(2);
		expect(lineOf(res, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '60',
			price: '100',
			targetAmount: '60',
			amount: '60',
			quantity: '0.600',
		});
		expect(lineOf(res, TSLA)).toEqual({
			isin: TSLA,
			symbol: 'TSLA',
			weight: '40',
			price: '100',
			targetAmount: '40',
			amount: '40',
			quantity: '0.400',
		});
	});

	it('T8-02 reads messy decimals back without float noise', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('33.3333'),
						price: new BigNumber('7'),
					},
					{
						isin: TSLA,
						weight: new BigNumber('33.3333'),
						price: new BigNumber('7'),
					},
					{
						isin: INE,
						weight: new BigNumber('33.3334'),
						price: new BigNumber('7'),
					},
				],
			},
			settings,
			now,
		);
		const res = await orderService.getOrder('42', BigInt(created.orderId));
		expect(res.lines).toHaveLength(3);
		for (const line of res.lines) {
			expect(line.quantity).toBe('4.761');
			expect(line.amount).toBe('33.327');
		}
		expect(res.uninvestedRemainder).toBe('0.019');
	});

	it('T8-03 uses the partner price without changing the stored price', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('500'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('100'),
						price: new BigNumber('250'),
					},
				],
			},
			settings,
			now,
		);
		const line = lineOf(res, AAPL);
		expect(line.price).toBe('250');
		expect(line.quantity).toBe('2.000');
		expect(line.amount).toBe('500');
		expect(res.uninvestedRemainder).toBe('0');
		const [stock] = await stockRepository.findByIsins(db, [AAPL]);
		expect(stock.price).toBe(100);
	});

	it('T8-04 adds an unknown stock with the buyer id and its code as its name', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: INE, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const line = lineOf(res, INE);
		expect(line.symbol).toBe(INE);
		expect(line.price).toBe('100');
		expect(line.quantity).toBe('1.000');
		expect(line.amount).toBe('100');
		const [stock] = await stockRepository.findByIsins(db, [INE]);
		expect(stock.isin).toBe(INE);
		expect(stock.ticker).toBe(INE);
		expect(stock.company_name).toBe(INE);
		expect(stock.created_by_user_id).toBe('42');
	});

	it('T8-05 rejects an inactive stock when inactive stocks are banned', async () => {
		await setInactive(AAPL);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
				},
				{ quantityDecimals: 3, allowInactiveStocks: false },
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-006');
		expect(err.detail).toBe('Inactive stocks: US0378331005');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-06 allows an inactive stock when inactive stocks are permitted', async () => {
		await setInactive(AAPL);
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			{ quantityDecimals: 3, allowInactiveStocks: true },
			now,
		);
		expect(res.amount).toBe('100');
		const line = lineOf(res, AAPL);
		expect(line.quantity).toBe('1.000');
		expect(line.amount).toBe('100');
	});

	it('T8-07 rejects an order too small to buy any shares', async () => {
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('0.01'),
					portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-007');
		expect(err.detail).toBe('Every line rounds to 0 shares');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-08 marks a Saturday order closed and schedules it for Monday', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-12T06:30:00.000Z'),
		);
		expect(res.marketOpen).toBe(false);
		expect(res.createdAt).toBe('2026-12-12T06:30:00.000Z');
		expect(res.executeAt).toBe('2026-12-14T14:30:00.000Z');
	});

	it('T8-09 lists orders newest first with their lines nested', async () => {
		const first = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const second = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: TSLA, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T15:30:00.000Z'),
		);
		const isinByOrderId = new Map([
			[first.orderId, AAPL],
			[second.orderId, TSLA],
		]);
		const res = await orderService.listOrders('42', { limit: 10, offset: 0 });
		expect(res).toHaveLength(2);
		expect(res[0].createdAt).toBe('2026-12-07T15:30:00.000Z');
		expect(res[1].createdAt).toBe('2026-12-07T15:00:00.000Z');
		for (const order of res) {
			expect(order.lines).toHaveLength(1);
			expect(order.lines[0].isin).toBe(isinByOrderId.get(order.orderId));
		}
	});

	it('T8-10 returns not-found for a missing order id', async () => {
		const err = await appErrorOf(
			orderService.getOrder('42', BigInt('999999999999999999')),
		);
		expect(err.status).toBe(404);
		expect(err.code).toBe('OS-0000-1003-0000-005');
		expect(err.detail).toBe('Order not found');
	});

	it('T8-11 sells exactly like buying and persists the side', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'SELL',
				amount: new BigNumber('100'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('60') },
					{ isin: TSLA, weight: new BigNumber('40') },
				],
			},
			settings,
			now,
		);
		expect(res.side).toBe('SELL');
		expect(res.amount).toBe('100');
		expect(lineOf(res, AAPL).quantity).toBe('0.600');
		expect(lineOf(res, TSLA).quantity).toBe('0.400');
		expect(res.uninvestedRemainder).toBe('0');
		const [row] = await db(TableName.ORDERS)
			.whereRaw('id = ?', [res.orderId])
			.select<{ side: string }[]>('side');
		expect(row.side).toBe('SELL');
	});

	it('T8-12 persists one orders row and two order_lines rows linked by id', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('60') },
					{ isin: TSLA, weight: new BigNumber('40') },
				],
			},
			settings,
			now,
		);
		const orderRows = await db(TableName.ORDERS)
			.whereRaw('id = ?', [res.orderId])
			.select<
				{
					id_text: string;
					user_id: string;
					side: string;
					amount: number;
					quantity_precision: number;
				}[]
			>(
				db.raw('CAST(id AS TEXT) as id_text'),
				'user_id',
				'side',
				'amount',
				'quantity_precision',
			);
		expect(orderRows).toHaveLength(1);
		expect(orderRows[0].id_text).toBe(res.orderId);
		expect(orderRows[0].user_id).toBe('42');
		expect(orderRows[0].side).toBe('BUY');
		expect(orderRows[0].amount).toBe(100);
		expect(orderRows[0].quantity_precision).toBe(3);

		const lineRows = await db(TableName.ORDER_LINES)
			.whereRaw('order_id = ?', [res.orderId])
			.select<
				{ order_id_text: string; user_id: string; stock_id_text: string }[]
			>(
				db.raw('CAST(order_id AS TEXT) as order_id_text'),
				'user_id',
				db.raw('CAST(stock_id AS TEXT) as stock_id_text'),
			);
		expect(lineRows).toHaveLength(2);
		for (const row of lineRows) {
			expect(row.order_id_text).toBe(res.orderId);
			expect(row.user_id).toBe('42');
		}
		const aaplId = await stockId(AAPL);
		const tslaId = await stockId(TSLA);
		expect(new Set(lineRows.map((row) => row.stock_id_text))).toEqual(
			new Set([aaplId.toString(), tslaId.toString()]),
		);
	});

	it('T8-13 keeps a zero line when another line gets shares', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('99'),
						price: new BigNumber('100'),
					},
					{
						isin: TSLA,
						weight: new BigNumber('1'),
						price: new BigNumber('2000'),
					},
				],
			},
			settings,
			now,
		);
		expect(lineOf(res, AAPL).quantity).toBe('0.990');
		expect(lineOf(res, AAPL).amount).toBe('99');
		expect(lineOf(res, TSLA).quantity).toBe('0.000');
		expect(lineOf(res, TSLA).amount).toBe('0');
		expect(res.uninvestedRemainder).toBe('1');
		expect(res.lines).toHaveLength(2);
		const stored = await orderLineRepository.findByOrderIds(db, '42', [
			BigInt(res.orderId),
		]);
		expect(stored).toHaveLength(2);
	});

	it('T8-14 chops fractions down with whole-share precision', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('100'),
						price: new BigNumber('7'),
					},
				],
			},
			{ quantityDecimals: 0, allowInactiveStocks: true },
			now,
		);
		expect(res.quantityPrecision).toBe(0);
		expect(lineOf(res, AAPL).quantity).toBe('14');
		expect(lineOf(res, AAPL).amount).toBe('98');
		expect(res.uninvestedRemainder).toBe('2');
	});

	it('T8-15 adds a new stock once across two users and keeps the first creator', async () => {
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: INE, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		await orderService.placeOrder(
			'99',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: INE, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const rows = await stockRepository.findByIsins(db, [INE]);
		expect(rows).toHaveLength(1);
		expect(rows[0].created_by_user_id).toBe('42');
	});

	it('T8-16 rolls back a new stock when the order is too small', async () => {
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('0.01'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-007');
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-17 rolls back and tags both layers when inserting lines fails', async () => {
		vi.spyOn(orderLineRepository, 'insertMany').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'orderLine.insertMany',
			}),
		);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1001-5101-000');
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-18 treats the exact open instant as open now', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T14:30:00.000Z'),
		);
		expect(res.marketOpen).toBe(true);
		expect(res.createdAt).toBe('2026-12-07T14:30:00.000Z');
		expect(res.executeAt).toBe('2026-12-07T14:30:00.000Z');
	});

	it('T8-19 treats the exact close instant as closed and waits for the next day', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T21:00:00.000Z'),
		);
		expect(res.marketOpen).toBe(false);
		expect(res.createdAt).toBe('2026-12-07T21:00:00.000Z');
		expect(res.executeAt).toBe('2026-12-08T14:30:00.000Z');
	});

	it('T8-20 drops trailing zeros on money but keeps quantity precision', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('30'),
						price: new BigNumber('25'),
					},
					{
						isin: TSLA,
						weight: new BigNumber('70'),
						price: new BigNumber('12.5'),
					},
				],
			},
			settings,
			now,
		);
		const res = await orderService.getOrder('42', BigInt(created.orderId));
		expect(res.amount).toBe('100');
		expect(res.uninvestedRemainder).toBe('0');
		expect(lineOf(res, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '30',
			price: '25',
			targetAmount: '30',
			amount: '30',
			quantity: '1.200',
		});
		expect(lineOf(res, TSLA)).toEqual({
			isin: TSLA,
			symbol: 'TSLA',
			weight: '70',
			price: '12.5',
			targetAmount: '70',
			amount: '70',
			quantity: '5.600',
		});
	});

	it('T8-21 converts every timestamp representation to the same UTC clock', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const id = BigInt(created.orderId);
		const real = await orderRepository.findById(db, id);
		if (real === undefined) {
			throw new Error('order not found');
		}
		const reps: (Date | number | string)[] = [
			DateTime.fromISO('2026-12-07T15:00:00.000Z').toJSDate(),
			1796655600000,
			'2026-12-07T15:00:00.000Z',
			'2026-12-07 15:00:00',
		];
		for (const rep of reps) {
			const spy = vi
				.spyOn(orderRepository, 'findById')
				.mockResolvedValue({ ...real, execute_at: rep, created_at: rep });
			const res = await orderService.getOrder('42', id);
			expect(res.executeAt).toBe('2026-12-07T15:00:00.000Z');
			expect(res.createdAt).toBe('2026-12-07T15:00:00.000Z');
			expect(res.marketOpen).toBe(true);
			spy.mockRestore();
		}
	});

	it('T8-22 hides another user order behind not-found', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const err = await appErrorOf(
			orderService.getOrder('99', BigInt(created.orderId)),
		);
		expect(err.status).toBe(404);
		expect(err.code).toBe('OS-0000-1003-0000-005');
		expect(err.detail).toBe('Order not found');
	});

	it('T8-23 tags getOrder and the repository when findById fails', async () => {
		vi.spyOn(orderRepository, 'findById').mockRejectedValue(
			AppError.from(new Error('db down')).addContext({
				repository: 'order.findById',
			}),
		);
		const err = await appErrorOf(
			orderService.getOrder('42', BigInt('179661780000000001')),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1003-5203-000');
	});

	it('T8-24 returns an empty list and never another user orders', async () => {
		await orderService.placeOrder(
			'99',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		expect(
			await orderService.listOrders('42', { limit: 10, offset: 0 }),
		).toEqual([]);
	});

	it('T8-25 pages past the newest order and keeps each order own lines', async () => {
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('60') },
					{ isin: TSLA, weight: new BigNumber('40') },
				],
			},
			settings,
			DateTime.fromISO('2026-12-07T15:30:00.000Z'),
		);
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: TSLA, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T16:00:00.000Z'),
		);
		const res = await orderService.listOrders('42', { limit: 2, offset: 1 });
		expect(res).toHaveLength(2);
		expect(res[0].createdAt).toBe('2026-12-07T15:30:00.000Z');
		expect(res[0].lines).toHaveLength(2);
		expect(new Set(res[0].lines.map((line) => line.isin))).toEqual(
			new Set([AAPL, TSLA]),
		);
		expect(res[1].createdAt).toBe('2026-12-07T15:00:00.000Z');
		expect(res[1].lines).toHaveLength(1);
		expect(res[1].lines[0].isin).toBe(AAPL);
	});

	it('T8-26 tags listOrders and the repository when findByUser fails', async () => {
		vi.spyOn(orderRepository, 'findByUser').mockRejectedValue(
			AppError.from(new Error('db down')).addContext({
				repository: 'order.findByUser',
			}),
		);
		const err = await appErrorOf(
			orderService.listOrders('42', { limit: 10, offset: 0 }),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1002-5202-000');
	});

	it('T8-27 lists every inactive stock in portfolio order', async () => {
		await setInactive(AAPL);
		await setInactive(TSLA);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [
						{ isin: TSLA, weight: new BigNumber('40') },
						{ isin: AAPL, weight: new BigNumber('60') },
					],
				},
				{ quantityDecimals: 3, allowInactiveStocks: false },
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-006');
		expect(err.detail).toBe('Inactive stocks: US88160R1014, US0378331005');
	});

	it('T8-28 adds a new stock while leaving a known stock untouched', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('60') },
					{ isin: INE, weight: new BigNumber('40') },
				],
			},
			settings,
			now,
		);
		expect(res.amount).toBe('100');
		expect(res.uninvestedRemainder).toBe('0');
		expect(lineOf(res, AAPL).symbol).toBe('AAPL');
		expect(lineOf(res, AAPL).amount).toBe('60');
		expect(lineOf(res, AAPL).quantity).toBe('0.600');
		expect(lineOf(res, INE).symbol).toBe(INE);
		expect(lineOf(res, INE).amount).toBe('40');
		expect(lineOf(res, INE).quantity).toBe('0.400');
		const [apple] = await stockRepository.findByIsins(db, [AAPL]);
		expect(apple.ticker).toBe('AAPL');
		expect(apple.created_by_user_id).toBeNull();
		const [ine] = await stockRepository.findByIsins(db, [INE]);
		expect(ine.ticker).toBe(INE);
		expect(ine.company_name).toBe(INE);
		expect(ine.created_by_user_id).toBe('42');
	});

	it('T8-29 uses a partner price for one line and the stored price for another', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('50'),
						price: new BigNumber('250'),
					},
					{ isin: TSLA, weight: new BigNumber('50') },
				],
			},
			settings,
			now,
		);
		expect(res.amount).toBe('100');
		expect(res.uninvestedRemainder).toBe('0');
		expect(lineOf(res, AAPL)).toMatchObject({
			price: '250',
			targetAmount: '50',
			quantity: '0.200',
			amount: '50',
		});
		expect(lineOf(res, TSLA)).toMatchObject({
			price: '100',
			targetAmount: '50',
			quantity: '0.500',
			amount: '50',
		});
		const [apple] = await stockRepository.findByIsins(db, [AAPL]);
		expect(apple.price).toBe(100);
	});

	it('T8-30 uses a non-default stored price when the caller sends none', async () => {
		await db(TableName.STOCKS).where('isin', AAPL).update({ price: 125.5 });
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('251'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		expect(res.amount).toBe('251');
		expect(res.uninvestedRemainder).toBe('0');
		expect(lineOf(res, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '100',
			price: '125.5',
			targetAmount: '251',
			amount: '251',
			quantity: '2.000',
		});
	});

	it('T8-31 keeps tiny remainders as plain decimals at 8 places', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('100'),
						price: new BigNumber('3'),
					},
				],
			},
			{ quantityDecimals: 8, allowInactiveStocks: true },
			now,
		);
		const res = await orderService.getOrder('42', BigInt(created.orderId));
		for (const order of [created, res]) {
			expect(order.quantityPrecision).toBe(8);
			expect(order.uninvestedRemainder).toBe('0.00000001');
			expect(lineOf(order, AAPL)).toEqual({
				isin: AAPL,
				symbol: 'AAPL',
				weight: '100',
				price: '3',
				targetAmount: '100',
				amount: '99.99999999',
				quantity: '33.33333333',
			});
		}
	});

	it('T8-32 reads exact decimals back for amount, weight, price and target', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100.05'),
				portfolio: [
					{
						isin: AAPL,
						weight: new BigNumber('33.3333'),
						price: new BigNumber('12.35'),
					},
					{
						isin: TSLA,
						weight: new BigNumber('66.6667'),
						price: new BigNumber('10'),
					},
				],
			},
			settings,
			now,
		);
		const res = await orderService.getOrder('42', BigInt(created.orderId));
		expect(res.amount).toBe('100.05');
		expect(res.uninvestedRemainder).toBe('0.005');
		expect(lineOf(res, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '33.3333',
			price: '12.35',
			targetAmount: '33.34996665',
			quantity: '2.700',
			amount: '33.345',
		});
		expect(lineOf(res, TSLA)).toEqual({
			isin: TSLA,
			symbol: 'TSLA',
			weight: '66.6667',
			price: '10',
			targetAmount: '66.70003335',
			quantity: '6.670',
			amount: '66.7',
		});
	});

	it('T8-33 keeps a zero whole-share line alongside a funded line', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('200'),
				portfolio: [
					{ isin: AAPL, weight: new BigNumber('99') },
					{ isin: TSLA, weight: new BigNumber('1') },
				],
			},
			{ quantityDecimals: 0, allowInactiveStocks: true },
			now,
		);
		expect(res.quantityPrecision).toBe(0);
		expect(res.uninvestedRemainder).toBe('100');
		expect(lineOf(res, AAPL)).toMatchObject({
			targetAmount: '198',
			quantity: '1',
			amount: '100',
		});
		expect(lineOf(res, TSLA)).toMatchObject({
			targetAmount: '2',
			quantity: '0',
			amount: '0',
		});
	});

	it('T8-34 splits and reads back a 501-stock order in batches', async () => {
		const portfolio = [
			...Array.from({ length: 500 }, (_, i) => ({
				isin: `BULK${String(i + 1).padStart(9, '0')}`,
				weight: new BigNumber('0.1996'),
			})),
			{ isin: 'BULK000000501', weight: new BigNumber('0.2') },
		];
		const created = await orderService.placeOrder(
			'42',
			{ side: 'BUY', amount: new BigNumber('100000'), portfolio },
			settings,
			now,
		);
		const res = await orderService.getOrder('42', BigInt(created.orderId));
		for (const order of [created, res]) {
			expect(order.lines).toHaveLength(501);
			expect(order.uninvestedRemainder).toBe('0');
			for (let i = 1; i <= 500; i += 1) {
				const line = lineOf(order, `BULK${String(i).padStart(9, '0')}`);
				expect(line.quantity).toBe('1.996');
				expect(line.amount).toBe('199.6');
			}
			expect(lineOf(order, 'BULK000000501').quantity).toBe('2.000');
			expect(lineOf(order, 'BULK000000501').amount).toBe('200');
		}
		const isins = portfolio.map((item) => item.isin);
		expect(await stockRepository.findByIsins(db, isins)).toHaveLength(501);
	});

	it('T8-35 stores and shows UTC even when now is in another zone', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T10:00:00.000-05:00'),
		);
		expect(res.marketOpen).toBe(true);
		expect(res.createdAt).toBe('2026-12-07T15:00:00.000Z');
		expect(res.executeAt).toBe('2026-12-07T15:00:00.000Z');
	});

	it('T8-36 marks a pre-open weekday order closed and schedules it for 09:30', async () => {
		const res = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T14:29:59.999Z'),
		);
		expect(res.marketOpen).toBe(false);
		expect(res.createdAt).toBe('2026-12-07T14:29:59.999Z');
		expect(res.executeAt).toBe('2026-12-07T14:30:00.000Z');
	});

	it('T8-37 names only the inactive stock in a mixed order', async () => {
		await setInactive(TSLA);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [
						{ isin: AAPL, weight: new BigNumber('50') },
						{ isin: TSLA, weight: new BigNumber('50') },
					],
				},
				{ quantityDecimals: 3, allowInactiveStocks: false },
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-006');
		expect(err.detail).toBe('Inactive stocks: US88160R1014');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-38 rolls back a new stock when a paused stock blocks the order', async () => {
		await setInactive(AAPL);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [
						{ isin: INE, weight: new BigNumber('50') },
						{ isin: AAPL, weight: new BigNumber('50') },
					],
				},
				{ quantityDecimals: 3, allowInactiveStocks: false },
				now,
			),
		);
		expect(err.status).toBe(422);
		expect(err.code).toBe('OS-0000-1001-0000-006');
		expect(err.detail).toBe('Inactive stocks: US0378331005');
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-39 orders same-instant orders by id desc and excludes other users', async () => {
		const aaplOrder = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const tslaOrder = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: TSLA, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		await orderService.placeOrder(
			'99',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		const isinByOrderId = new Map([
			[aaplOrder.orderId, AAPL],
			[tslaOrder.orderId, TSLA],
		]);
		const res = await orderService.listOrders('42', { limit: 20, offset: 0 });
		expect(res).toHaveLength(2);
		expect(res.every((order) => order.userId === '42')).toBe(true);
		expect(BigInt(res[0].orderId) > BigInt(res[1].orderId)).toBe(true);
		for (const order of res) {
			expect(order.lines).toHaveLength(1);
			expect(order.lines[0].isin).toBe(isinByOrderId.get(order.orderId));
		}
	});

	it('T8-40 limits to the newest order and pages past the end to empty', async () => {
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: TSLA, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-07T15:30:00.000Z'),
		);
		const first = await orderService.listOrders('42', { limit: 1, offset: 0 });
		expect(first).toHaveLength(1);
		expect(first[0].createdAt).toBe('2026-12-07T15:30:00.000Z');
		expect(
			await orderService.listOrders('42', { limit: 20, offset: 2 }),
		).toEqual([]);
	});

	it('T8-41 keeps leading zeros in the user id and isolates it from another user', async () => {
		const created = await orderService.placeOrder(
			'0042',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		expect(created.userId).toBe('0042');
		const fetched = await orderService.getOrder(
			'0042',
			BigInt(created.orderId),
		);
		expect(fetched.userId).toBe('0042');
		expect(
			await orderService.listOrders('42', { limit: 20, offset: 0 }),
		).toEqual([]);
		const err = await appErrorOf(
			orderService.getOrder('42', BigInt(created.orderId)),
		);
		expect(err.status).toBe(404);
		expect(err.code).toBe('OS-0000-1003-0000-005');
		expect(err.detail).toBe('Order not found');
	});

	it('T8-42 tags placeOrder and the stock-insert repository on failure', async () => {
		vi.spyOn(stockRepository, 'insertMissing').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'stock.insertMissing',
			}),
		);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1001-5001-000');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-43 rolls back a new stock when the stock lookup fails', async () => {
		vi.spyOn(stockRepository, 'findByIsins').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'stock.findByIsins',
			}),
		);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1001-5002-000');
		vi.restoreAllMocks();
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-44 rolls back a new stock when the order insert fails', async () => {
		vi.spyOn(orderRepository, 'insert').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'order.insert',
			}),
		);
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1001-5201-000');
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
		expect(await db(TableName.ORDER_LINES).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T8-45 tags getOrder and the line-lookup repository on failure', async () => {
		const created = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		vi.spyOn(orderLineRepository, 'findByOrderIds').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'orderLine.findByOrderIds',
			}),
		);
		const err = await appErrorOf(
			orderService.getOrder('42', BigInt(created.orderId)),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1003-5103-000');
	});

	it('T8-46 tags listOrders and the line-lookup repository on failure', async () => {
		await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			now,
		);
		vi.spyOn(orderLineRepository, 'findByOrderIds').mockRejectedValue(
			new AppError(ErrorCodes.INTERNAL).addContext({
				repository: 'orderLine.findByOrderIds',
			}),
		);
		const err = await appErrorOf(
			orderService.listOrders('42', { limit: 20, offset: 0 }),
		);
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1002-5103-000');
	});

	it('T8-47 rejects and saves nothing when a saved line points at a stock it did not read', async () => {
		// Wrap the real insertMany so its rows point at a stock that was never read.
		const realInsertMany =
			orderLineRepository.insertMany.bind(orderLineRepository);
		const spy = vi
			.spyOn(orderLineRepository, 'insertMany')
			.mockImplementation(async (executor, rows) => {
				const saved = await realInsertMany(executor, rows);
				return saved.map((line) => ({ ...line, stock_id: BigInt(999999) }));
			});
		const err = await appErrorOf(
			orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [{ isin: INE, weight: new BigNumber('100') }],
				},
				settings,
				now,
			),
		);
		spy.mockRestore();
		expect(err.status).toBe(500);
		expect(err.code).toBe('OS-0000-1001-0000-000');
		expect(await stockRepository.findByIsins(db, [INE])).toEqual([]);
		expect(
			await db(TableName.ORDERS)
				.where('user_id', '42')
				.count({ c: '*' })
				.first(),
		).toEqual({ c: 0 });
		expect(
			await db(TableName.ORDER_LINES)
				.where('user_id', '42')
				.count({ c: '*' })
				.first(),
		).toEqual({ c: 0 });
	});

	it('T11-23 places a 60/40 order during the New York session', async () => {
		const instant = DateTime.fromISO('2026-12-07T15:00:00.000Z', {
			zone: 'utc',
		});
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			vi.setSystemTime(instant.toJSDate());
			const order = await orderService.placeOrder(
				'42',
				{
					side: 'BUY',
					amount: new BigNumber('100'),
					portfolio: [
						{ isin: AAPL, weight: new BigNumber('60') },
						{ isin: TSLA, weight: new BigNumber('40') },
					],
				},
				settings,
				instant,
			);
			expect(order.orderId).toMatch(/^1796655600000\d{5}$/);
			expect(order).toMatchObject({
				marketOpen: true,
				createdAt: '2026-12-07T15:00:00.000Z',
				executeAt: '2026-12-07T15:00:00.000Z',
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('T11-25 schedules a Saturday order for Monday open', async () => {
		const order = await orderService.placeOrder(
			'42',
			{
				side: 'BUY',
				amount: new BigNumber('100'),
				portfolio: [{ isin: AAPL, weight: new BigNumber('100') }],
			},
			settings,
			DateTime.fromISO('2026-12-12T06:30:00.000Z', { zone: 'utc' }),
		);
		expect(order).toMatchObject({
			marketOpen: false,
			createdAt: '2026-12-12T06:30:00.000Z',
			executeAt: '2026-12-14T14:30:00.000Z',
		});
	});
});
