import knex, { type Knex } from 'knex';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import config from 'database/config';
import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { repositoryCodes } from 'errors/locationCodes/index';
import { orderRepositoryCodes } from 'errors/locationCodes/order.codes';
import { withContext } from 'errors/withContext';
import { BaseRepository, Repository } from 'repositories/baseRepository';
import { orderLineRepository } from 'repositories/orderLineRepository';
import { orderRepository } from 'repositories/orderRepository';
import { stockRepository } from 'repositories/stockRepository';
import type { Order } from 'types/database/order';
import type { OrderLineInsert } from 'types/database/orderLine';
import { TableName } from 'types/enums/tableName';

const INT64_MAX = BigInt('9223372036854775807');
const t1 = DateTime.fromISO('2026-01-01T00:00:00.000Z').toJSDate();
const t2 = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();

// A minimal Knex-like stub: callable as executor(table), with a .raw on the
// callable itself (as knex has), whose insert().returning() resolves to `rows`.
const stubExecutor = (rows: Record<string, unknown>[]): Knex => {
	const query = (): {
		insert: () => { returning: () => Promise<Record<string, unknown>[]> };
	} => ({ insert: () => ({ returning: () => Promise.resolve(rows) }) });
	const raw = (sql: string): string => sql;
	return Object.assign(query, { raw }) as unknown as Knex;
};

describe('repositories (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Reset between tests. Delete children before parents: order_lines references
	// orders and stocks.
	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.ORDERS).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
	});

	const stockId = async (isin: string): Promise<bigint> => {
		const rows = await stockRepository.findByIsins(db, [isin]);
		if (rows.length === 0) {
			throw new Error(`seeded stock ${isin} not found`);
		}
		return rows[0].id;
	};

	// Direct-inserts an orders row with an explicit id, so order_lines can
	// reference it and the id can be asserted exactly.
	const seedOrder = async (opts: {
		id: bigint;
		userId: string;
		createdAt: Date;
	}): Promise<void> => {
		await db(TableName.ORDERS).insert({
			id: opts.id,
			user_id: opts.userId,
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: opts.createdAt,
			created_at: opts.createdAt,
		});
	};

	const lineFor = (opts: {
		orderId: bigint;
		userId: string;
		stock: bigint;
	}): Omit<OrderLineInsert, 'id'> => ({
		order_id: opts.orderId,
		user_id: opts.userId,
		stock_id: opts.stock,
		weight: '100.0000',
		price: '100.0000',
		target_amount: '100.00000000',
		quantity: '1.00000000',
		amount: '100.000000000000',
	});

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

	// o1 (2 lines, t1) and o2 (1 line, t2) for user '1'; o3 (1 line, t2) for '2'.
	const insertPagingFixture = async (): Promise<{
		o1: bigint;
		o2: bigint;
		o3: bigint;
	}> => {
		const o1 = BigInt('179670150012300001');
		const o2 = BigInt('179670150012300002');
		const o3 = BigInt('179670150012300003');
		await seedOrder({ id: o1, userId: '1', createdAt: t1 });
		await seedOrder({ id: o2, userId: '1', createdAt: t2 });
		await seedOrder({ id: o3, userId: '2', createdAt: t2 });
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: o1, userId: '1', stock: aapl }),
			lineFor({ orderId: o1, userId: '1', stock: tsla }),
			lineFor({ orderId: o2, userId: '1', stock: aapl }),
			lineFor({ orderId: o3, userId: '2', stock: aapl }),
		]);
		return { o1, o2, o3 };
	};

	it('T6-08 inserts a brand-new isin once under concurrent inserts', async () => {
		await Promise.all([
			stockRepository.insertMissing(db, ['INE002A01018'], '42'),
			stockRepository.insertMissing(db, ['INE002A01018'], '42'),
		]);
		const rows = await stockRepository.findByIsins(db, ['INE002A01018']);
		expect(rows).toHaveLength(1);
		expect(rows[0].isin).toBe('INE002A01018');
		expect(rows[0].ticker).toBe('INE002A01018');
		expect(rows[0].company_name).toBe('INE002A01018');
		expect(rows[0].created_by_user_id).toBe('42');
	});

	it('T6-09 does not change the creator of an existing seeded stock', async () => {
		await stockRepository.insertMissing(db, ['US0378331005'], '42');
		const rows = await stockRepository.findByIsins(db, ['US0378331005']);
		expect(rows).toHaveLength(1);
		expect(rows[0].isin).toBe('US0378331005');
		expect(rows[0].ticker).toBe('AAPL');
		expect(rows[0].created_by_user_id).toBeNull();
	});

	it('T6-10 returns only the requested isin', async () => {
		const rows = await stockRepository.findByIsins(db, ['US0378331005']);
		expect(rows).toHaveLength(1);
		expect(rows[0].isin).toBe('US0378331005');
		expect(rows[0].ticker).toBe('AAPL');
	});

	it('T6-11 lists a user order ids newest first without duplicating multi-line orders', async () => {
		const { o1, o2 } = await insertPagingFixture();
		const ids = (await orderRepository.findByUser(db, '1', 20, 0)).map(
			(o) => o.id,
		);
		expect(ids).toHaveLength(2);
		expect(ids[0]).toBe(o2);
		expect(ids[1]).toBe(o1);
	});

	it('T6-12 pages order ids with limit and offset', async () => {
		const { o1 } = await insertPagingFixture();
		const ids = (await orderRepository.findByUser(db, '1', 1, 1)).map(
			(o) => o.id,
		);
		expect(ids).toHaveLength(1);
		expect(ids[0]).toBe(o1);
	});

	it('T6-13 fetches only the user order lines with each stock isin and ticker', async () => {
		const { o1, o3 } = await insertPagingFixture();
		const rows = await orderLineRepository.findByOrderIds(db, '1', [o1, o3]);
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.order_id).toBe(o1);
			expect(row.user_id).toBe('1');
			expect(typeof row.isin).toBe('string');
			expect(typeof row.ticker).toBe('string');
		}
	});

	it('T6-14 reads an 18-digit order id back without losing digits', async () => {
		const o1 = BigInt('179670150012300001');
		await seedOrder({ id: o1, userId: '1', createdAt: t1 });
		const aapl = await stockId('US0378331005');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: o1, userId: '1', stock: aapl }),
		]);
		const orders = await orderRepository.findByUser(db, '1', 20, 0);
		expect(orders).toHaveLength(1);
		expect(typeof orders[0].id).toBe('bigint');
		expect(orders[0].id).toBe(BigInt('179670150012300001'));
		const rows = await orderLineRepository.findByOrderIds(db, '1', [
			BigInt('179670150012300001'),
		]);
		expect(rows).toHaveLength(1);
		expect(typeof rows[0].order_id).toBe('bigint');
		expect(rows[0].order_id).toBe(BigInt('179670150012300001'));
	});

	it('T6-19 treats an empty list as a no-op and dedupes within one call', async () => {
		await stockRepository.insertMissing(db, [], '42');
		await stockRepository.insertMissing(
			db,
			['INE009A01021', 'INE009A01021'],
			'42',
		);
		const rows = await stockRepository.findByIsins(db, ['INE009A01021']);
		expect(rows).toHaveLength(1);
		expect(rows[0].isin).toBe('INE009A01021');
		expect(rows[0].ticker).toBe('INE009A01021');
		expect(rows[0].company_name).toBe('INE009A01021');
		expect(rows[0].created_by_user_id).toBe('42');
	});

	it('T6-20 keeps the first creator when a second user reuses the stock', async () => {
		await stockRepository.insertMissing(db, ['INE002A01018'], '42');
		await stockRepository.insertMissing(db, ['INE002A01018'], '99');
		const rows = await stockRepository.findByIsins(db, ['INE002A01018']);
		expect(rows).toHaveLength(1);
		expect(rows[0].isin).toBe('INE002A01018');
		expect(rows[0].created_by_user_id).toBe('42');
	});

	it('T6-21 returns an empty array for no isins or a missing isin', async () => {
		expect(await stockRepository.findByIsins(db, [])).toEqual([]);
		expect(await stockRepository.findByIsins(db, ['MISSING0001'])).toEqual([]);
	});

	it('T6-22 no-ops an empty insert and round-trips one full order line', async () => {
		const orderId = BigInt('179670150012300010');
		await seedOrder({ id: orderId, userId: '10', createdAt: t1 });
		const aapl = await stockId('US0378331005');
		await orderLineRepository.insertMany(db, []);
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId, userId: '10', stock: aapl }),
		]);
		const rows = await orderLineRepository.findByOrderIds(db, '10', [orderId]);
		expect(rows).toHaveLength(1);
		expect(rows[0].order_id).toBe(orderId);
		expect(rows[0].weight).toBe(100);
		expect(rows[0].price).toBe(100);
		expect(rows[0].target_amount).toBe(100);
		expect(rows[0].quantity).toBe(1);
		expect(rows[0].amount).toBe(100);
		expect(rows[0].isin).toBe('US0378331005');
		expect(rows[0].ticker).toBe('AAPL');
	});

	it('T6-23 rolls back a stock, order and order line in a cancelled transaction', async () => {
		const aapl = await stockId('US0378331005');
		const trx = await db.transaction();
		try {
			await stockRepository.insertMissing(trx, ['TRXNEWISIN01'], '42');
			const order = await orderRepository.insert(trx, {
				user_id: '55',
				side: 'BUY',
				amount: '100.00',
				quantity_precision: 2,
				execute_at: t1,
				created_at: t1,
			});
			await orderLineRepository.insertMany(trx, [
				lineFor({ orderId: order.id, userId: '55', stock: aapl }),
			]);
			const inside = await stockRepository.findByIsins(trx, ['TRXNEWISIN01']);
			expect(inside).toHaveLength(1);
			expect(inside[0].isin).toBe('TRXNEWISIN01');
		} finally {
			await trx.rollback();
		}
		expect(await stockRepository.findByIsins(db, ['TRXNEWISIN01'])).toEqual([]);
		expect(await orderRepository.findByUser(db, '55', 20, 0)).toEqual([]);
	});

	it('T6-24 orders same-time orders by id desc and pages past the end to empty', async () => {
		const ts = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();
		const oA = BigInt('179670150012300001');
		const oB = BigInt('179670150012300002');
		await seedOrder({ id: oA, userId: '77', createdAt: ts });
		await seedOrder({ id: oB, userId: '77', createdAt: ts });
		expect(
			(await orderRepository.findByUser(db, '77', 20, 0)).map((o) => o.id),
		).toEqual([oB, oA]);
		expect(await orderRepository.findByUser(db, '77', 20, 5)).toEqual([]);
		expect(await orderRepository.findByUser(db, '78', 20, 0)).toEqual([]);
	});

	it('T6-25 returns empty for no ids and keeps line order for near-equal order ids', async () => {
		const o1 = BigInt('179670150012300001');
		const o2 = BigInt('179670150012300002');
		const ts = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();
		await seedOrder({ id: o1, userId: '88', createdAt: ts });
		await seedOrder({ id: o2, userId: '88', createdAt: ts });
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: o1, userId: '88', stock: aapl }),
			lineFor({ orderId: o1, userId: '88', stock: tsla }),
			lineFor({ orderId: o2, userId: '88', stock: aapl }),
		]);
		expect(await orderLineRepository.findByOrderIds(db, '88', [])).toEqual([]);
		const rows = await orderLineRepository.findByOrderIds(db, '88', [o1, o2]);
		expect(rows).toHaveLength(3);
		expect(rows[0].id < rows[1].id).toBe(true);
		expect(rows[1].id < rows[2].id).toBe(true);
		// Ids are random within a millisecond, so match rows by id, not position.
		const forO1 = rows.filter((r) => r.order_id === o1);
		const forO2 = rows.filter((r) => r.order_id === o2);
		expect(forO1).toHaveLength(2);
		expect(forO2).toHaveLength(1);
		expect(forO1.map((r) => r.ticker).sort()).toEqual(['AAPL', 'TSLA']);
		expect(o1).not.toBe(o2);
	});

	it('T6-26 wraps a database failure in a 500 AppError with the function location code', async () => {
		const validLine = lineFor({
			orderId: BigInt('179670150012300001'),
			userId: '1',
			stock: BigInt('1'),
		});
		// App config (compileSqlOnError: false) on an empty DB, so the real SqliteError shows.
		const broken = knex(config);
		try {
			const cases: { run: () => Promise<unknown>; code: string }[] = [
				{
					run: () =>
						stockRepository.insertMissing(broken, ['INE002A01018'], '42'),
					code: 'OS-0000-0000-5001-000',
				},
				{
					run: () => stockRepository.findByIsins(broken, ['US0378331005']),
					code: 'OS-0000-0000-5002-000',
				},
				{
					run: () => orderLineRepository.insertMany(broken, [validLine]),
					code: 'OS-0000-0000-5101-000',
				},
				{
					run: () => orderRepository.findByUser(broken, '1', 20, 0),
					code: 'OS-0000-0000-5202-000',
				},
				{
					run: () =>
						orderLineRepository.findByOrderIds(broken, '1', [
							BigInt('179670150012300001'),
						]),
					code: 'OS-0000-0000-5103-000',
				},
			];
			for (const { run, code } of cases) {
				const err = await appErrorOf(run());
				expect(err.status).toBe(500);
				expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
				expect(err.code).toBe(code);
				const cause = err.cause as { name?: string; message?: string };
				expect(cause.name).toBe('SqliteError');
				expect(cause.message).toContain('no such table');
			}
		} finally {
			await broken.destroy();
		}
	});

	it('T6-29 inserts and reads back an order with more than 500 lines', async () => {
		const isins = Array.from(
			{ length: 501 },
			(_, i) => `BULK${String(i + 1).padStart(9, '0')}`,
		);
		await stockRepository.insertMissing(db, isins, '42');
		const stocks = await stockRepository.findByIsins(db, isins);
		expect(stocks).toHaveLength(501);
		const orderId = BigInt('179670150012300099');
		await seedOrder({ id: orderId, userId: '42', createdAt: t1 });
		const lines = stocks.map((stock) =>
			lineFor({ orderId, userId: '42', stock: stock.id }),
		);
		await orderLineRepository.insertMany(db, lines);
		expect(await stockRepository.findByIsins(db, isins)).toHaveLength(501);
		const rows = await orderLineRepository.findByOrderIds(db, '42', [orderId]);
		expect(rows).toHaveLength(501);
		expect(rows.every((r) => r.order_id === orderId)).toBe(true);
	});

	it('T6-30 returns the inserted order lines ordered by id with exact bigint order ids', async () => {
		const orderId = BigInt('179670150012300031');
		await seedOrder({ id: orderId, userId: '31', createdAt: t1 });
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		const saved = await orderLineRepository.insertMany(db, [
			{ ...lineFor({ orderId, userId: '31', stock: aapl }), weight: '60.0000' },
			{ ...lineFor({ orderId, userId: '31', stock: tsla }), weight: '40.0000' },
		]);
		expect(saved).toHaveLength(2);
		expect(saved[0].id < saved[1].id).toBe(true);
		expect(typeof saved[0].id).toBe('bigint');
		expect(typeof saved[1].id).toBe('bigint');
		for (const line of saved) {
			expect(typeof line.order_id).toBe('bigint');
			expect(line.order_id).toBe(BigInt('179670150012300031'));
			expect(line.user_id).toBe('31');
		}
		// Ids are random within a millisecond, so match rows by stock_id, not position.
		const aaplLine = saved.find((line) => line.stock_id === aapl);
		const tslaLine = saved.find((line) => line.stock_id === tsla);
		expect(aaplLine?.weight).toBe(60);
		expect(tslaLine?.weight).toBe(40);
		expect(await orderLineRepository.insertMany(db, [])).toEqual([]);
	});

	it('T6-31 inserts one order line and returns it', async () => {
		const orderId = BigInt('179670150012300032');
		await seedOrder({ id: orderId, userId: '32', createdAt: t1 });
		const aapl = await stockId('US0378331005');
		const saved = await orderLineRepository.insert(
			db,
			lineFor({ orderId, userId: '32', stock: aapl }),
		);
		expect(Array.isArray(saved)).toBe(false);
		expect(typeof saved.id).toBe('bigint');
		expect(typeof saved.order_id).toBe('bigint');
		expect(saved.order_id).toBe(BigInt('179670150012300032'));
		expect(saved.amount).toBe(100);
		const rows = await orderLineRepository.findByOrderIds(db, '32', [orderId]);
		expect(rows).toHaveLength(1);
		expect(rows[0].id).toBe(saved.id);
	});

	it('T6-32 wraps an insert failure in a 500 AppError with the orderLine.insert code', async () => {
		const broken = knex(config);
		try {
			const err = await appErrorOf(
				orderLineRepository.insert(
					broken,
					lineFor({
						orderId: BigInt('179670150012300032'),
						userId: '32',
						stock: BigInt('1'),
					}),
				),
			);
			expect(err.status).toBe(500);
			expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
			expect(err.code).toBe('OS-0000-0000-5104-000');
			const cause = err.cause as { name?: string; message?: string };
			expect(cause.name).toBe('SqliteError');
			expect(cause.message).toContain('no such table');
		} finally {
			await broken.destroy();
		}
	});

	it('T6-33 fails safely when insert returns no rows', async () => {
		// Stub whose RETURNING gives [], to hit insert's guard.
		const stub = stubExecutor([]);
		const err = await appErrorOf(
			orderLineRepository.insert(
				stub,
				lineFor({
					orderId: BigInt('179670150012300033'),
					userId: '33',
					stock: BigInt('1'),
				}),
			),
		);
		expect(err.status).toBe(500);
		expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
		expect(err.code).toBe('OS-0000-0000-5104-000');
		expect(err.detail).toBeUndefined();
	});

	// Not a sheet row: proves db(TableName.X) stays typed (an unknown column is a type error).
	it('keeps a TableName-based query typed against its literal key', async () => {
		const row = await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.first();
		// @ts-expect-error a column that is not on the typed Stock row is rejected
		expect(row?.notAStockColumn).toBeUndefined();
	});

	it('T7-08 saves a 1,000-line order with distinct ids read back exactly', async () => {
		const isins = Array.from(
			{ length: 1000 },
			(_, i) => `BIGORD${String(i + 1).padStart(7, '0')}`,
		);
		await stockRepository.insertMissing(db, isins, '42');
		const stocks = await stockRepository.findByIsins(db, isins);
		expect(stocks).toHaveLength(1000);
		const order = await orderRepository.insert(db, {
			user_id: '42',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t1,
			created_at: t1,
		});
		const lines = stocks.map((stock) =>
			lineFor({ orderId: order.id, userId: '42', stock: stock.id }),
		);
		const saved = await orderLineRepository.insertMany(db, lines);
		expect(saved).toHaveLength(1000);
		expect(new Set(saved.map((r) => r.id)).size).toBe(1000);
		for (const line of saved) {
			expect(typeof line.id).toBe('bigint');
			expect(line.id.toString()).toMatch(/^\d{18}$/);
		}
		for (let i = 1; i < saved.length; i += 1) {
			expect(saved[i].id > saved[i - 1].id).toBe(true);
		}
		const fetched = await orderLineRepository.findByOrderIds(db, '42', [
			order.id,
		]);
		expect(fetched).toHaveLength(1000);
		for (let i = 0; i < fetched.length; i += 1) {
			expect(typeof fetched[i].id).toBe('bigint');
			expect(fetched[i].id).toBe(saved[i].id);
			expect(fetched[i].order_id).toBe(order.id);
			expect(typeof fetched[i].stock_id).toBe('bigint');
		}
	});

	it('T7-09 inserts an order and reads it back by its generated id', async () => {
		const ts = DateTime.fromISO('2026-12-07T04:30:00.000Z').toJSDate();
		const saved = await orderRepository.insert(db, {
			user_id: '42',
			side: 'BUY',
			amount: '1234.56',
			quantity_precision: 3,
			execute_at: ts,
			created_at: ts,
		});
		expect(typeof saved.id).toBe('bigint');
		expect(saved.id.toString()).toMatch(/^\d{18}$/);
		const found = await orderRepository.findById(db, saved.id);
		expect(found).toBeDefined();
		expect(typeof found?.id).toBe('bigint');
		expect(found?.id).toBe(saved.id);
		expect(found?.user_id).toBe('42');
		expect(found?.side).toBe('BUY');
		expect(found?.amount).toBe(1234.56);
		expect(found?.quantity_precision).toBe(3);
		expect(found?.execute_at).toBe(ts.getTime());
		expect(found?.created_at).toBe(ts.getTime());
	});

	it('T7-10 returns undefined for an unknown order id', async () => {
		expect(
			await orderRepository.findById(db, BigInt('179670150012399999')),
		).toBeUndefined();
	});

	it('T7-11 lists a user orders newest first with paging, excluding other users', async () => {
		const o1 = await orderRepository.insert(db, {
			user_id: '1',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t1,
			created_at: t1,
		});
		const o2 = await orderRepository.insert(db, {
			user_id: '1',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t2,
			created_at: t2,
		});
		const o3 = await orderRepository.insert(db, {
			user_id: '2',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t2,
			created_at: t2,
		});
		const first = await orderRepository.findByUser(db, '1', 20, 0);
		expect(first).toHaveLength(2);
		expect(first[0].id).toBe(o2.id);
		expect(first[1].id).toBe(o1.id);
		expect(first.every((o) => o.user_id === '1')).toBe(true);
		const second = await orderRepository.findByUser(db, '1', 1, 1);
		expect(second).toHaveLength(1);
		expect(second[0].id).toBe(o1.id);
		expect(first.map((o) => o.id)).not.toContain(o3.id);
	});

	it('T7-12 gives a brand-new stock an 18-digit bigint id', async () => {
		await stockRepository.insertMissing(db, ['INE002A01018'], '42');
		const rows = await stockRepository.findByIsins(db, ['INE002A01018']);
		expect(rows).toHaveLength(1);
		expect(typeof rows[0].id).toBe('bigint');
		expect(rows[0].id.toString()).toMatch(/^\d{18}$/);
		expect(rows[0].id <= INT64_MAX).toBe(true);
		expect(rows[0].isin).toBe('INE002A01018');
		expect(rows[0].ticker).toBe('INE002A01018');
		expect(rows[0].company_name).toBe('INE002A01018');
		expect(rows[0].created_by_user_id).toBe('42');
	});

	it('T7-13 wraps an order insert failure in a 500 AppError with the -5201- code', async () => {
		const ts = DateTime.fromISO('2026-12-07T04:30:00.000Z').toJSDate();
		const broken = knex(config);
		try {
			const err = await appErrorOf(
				orderRepository.insert(broken, {
					user_id: '42',
					side: 'BUY',
					amount: '100.00',
					quantity_precision: 3,
					execute_at: ts,
					created_at: ts,
				}),
			);
			expect(err.status).toBe(500);
			expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
			expect(err.code).toBe('OS-0000-0000-5201-000');
			const cause = err.cause as { name?: string; message?: string };
			expect(cause.name).toBe('SqliteError');
			expect(cause.message).toContain('no such table');
		} finally {
			await broken.destroy();
		}
	});

	it('T7-20 lists the new repository codes and drops the old find-order-ids code', () => {
		expect(orderRepositoryCodes).toEqual({
			'stock.insertMissing': '5001',
			'stock.findByIsins': '5002',
			'orderLine.insertMany': '5101',
			'orderLine.findByOrderIds': '5103',
			'orderLine.insert': '5104',
			'orderLine.findById': '5105',
			'order.insert': '5201',
			'order.findByUser': '5202',
			'order.findById': '5203',
			'order.insertMany': '5204',
		});
		expect('orderLine.findOrderIds' in orderRepositoryCodes).toBe(false);
		expect(repositoryCodes).toEqual({
			default: '0000',
			...orderRepositoryCodes,
		});
	});

	it('T7-21 registers the orders table and exposes only the allowed repository methods', async () => {
		expect(TableName.ORDERS).toBe('orders');
		for (const method of ['insert', 'findById', 'findByUser'] as const) {
			expect(typeof orderRepository[method]).toBe('function');
		}
		for (const method of ['insert', 'insertMany', 'findByOrderIds'] as const) {
			expect(typeof orderLineRepository[method]).toBe('function');
		}
		expect('findOrderIds' in orderRepository).toBe(false);
		expect('findOrderIds' in orderLineRepository).toBe(false);
		const row = await db(TableName.ORDERS).where('user_id', 'x').first();
		// @ts-expect-error a column that is not on the typed Order row is rejected
		expect(row?.notAnOrderColumn).toBeUndefined();
	});

	it('T7-22 tags a plain failure with the caller code and keeps a specific inner code', async () => {
		// Both methods carry the same key; the second throws an already-tagged error.
		class TaggedRepository extends Repository {
			@withContext('order.insert')
			public crash(): Promise<never> {
				throw new Error('boom');
			}

			@withContext('order.insert')
			public notFound(): Promise<never> {
				throw new AppError(ErrorCodes.ORDER_NOT_FOUND).addContext({
					repository: 'order.findById',
				});
			}
		}
		const repo = new TaggedRepository();
		const err1 = await appErrorOf(repo.crash());
		expect(err1.status).toBe(500);
		expect(err1.errorCode).toBe(ErrorCodes.INTERNAL);
		expect(err1.code).toBe('OS-0000-0000-5201-000');
		expect((err1.cause as Error).message).toBe('boom');
		const err2 = await appErrorOf(repo.notFound());
		expect(err2.status).toBe(404);
		expect(err2.errorCode).toBe(ErrorCodes.ORDER_NOT_FOUND);
		expect(err2.code).toBe('OS-0000-0000-5203-005');
	});

	// Not a sheet row: @withContext fails loudly on a member with no method to wrap.
	it('refuses to decorate a member that is not a method', () => {
		const decorate = withContext('order.insert');
		const host = { addLayerContext: (error: AppError): AppError => error };
		expect(() => {
			decorate(host, 'notAMethod', {});
		}).toThrow(AppError);
	});

	it('T7-23 fails safely when a single insert returns no rows', async () => {
		const stub = stubExecutor([]);
		const orderErr = await appErrorOf(
			orderRepository.insert(stub, {
				user_id: '42',
				side: 'BUY',
				amount: '100.00',
				quantity_precision: 2,
				execute_at: t1,
				created_at: t1,
			}),
		);
		expect(orderErr.status).toBe(500);
		expect(orderErr.errorCode).toBe(ErrorCodes.INTERNAL);
		expect(orderErr.code).toBe('OS-0000-0000-5201-000');
		expect(orderErr.detail).toBeUndefined();
		const lineErr = await appErrorOf(
			orderLineRepository.insert(
				stub,
				lineFor({
					orderId: BigInt('179670150012300001'),
					userId: '42',
					stock: BigInt('1'),
				}),
			),
		);
		expect(lineErr.status).toBe(500);
		expect(lineErr.errorCode).toBe(ErrorCodes.INTERNAL);
		expect(lineErr.code).toBe('OS-0000-0000-5104-000');
		expect(lineErr.detail).toBeUndefined();
	});

	it('T7-24 sorts insertMany results ascending by exact bigint id', async () => {
		const stub = stubExecutor([
			{ id_text: '179670150012300005', name: 'b' },
			{ id_text: '179670150012300002', name: 'a' },
		]);
		// The smallest table repository; only the base's insertMany is used.
		class NamedRepository extends BaseRepository<
			{ id: bigint; name: string },
			{ id: bigint; name: string }
		> {
			protected readonly table = TableName.ORDERS;

			protected readonly bigintColumns = ['id'] as const;

			protected readonly codes = {
				insert: 'order.insert',
				insertMany: 'order.insertMany',
				findById: 'order.findById',
			} as const;
		}
		const rows = await new NamedRepository().insertMany(stub, [
			{ name: 'b' },
			{ name: 'a' },
		]);
		expect(rows).toHaveLength(2);
		expect(rows[0].id).toBe(BigInt('179670150012300002'));
		expect(rows[1].id).toBe(BigInt('179670150012300005'));
		expect(typeof rows[0].id).toBe('bigint');
		expect(typeof rows[1].id).toBe('bigint');
	});

	it('T7-25 orders same-time orders by id desc and pages past the end to empty', async () => {
		const ts = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();
		await orderRepository.insert(db, {
			user_id: '77',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
		});
		await orderRepository.insert(db, {
			user_id: '77',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
		});
		await orderRepository.insert(db, {
			user_id: '78',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
		});
		// Identical created_at, so the DB tiebreaks on id desc regardless of insert order.
		const first = await orderRepository.findByUser(db, '77', 20, 0);
		expect(first).toHaveLength(2);
		expect(first[0].id > first[1].id).toBe(true);
		expect(first.every((o) => typeof o.id === 'bigint')).toBe(true);
		expect(await orderRepository.findByUser(db, '77', 20, 5)).toEqual([]);
		expect(await orderRepository.findByUser(db, '99', 20, 0)).toEqual([]);
	});

	it('T7-26 keeps an existing stock id while giving 501 new stocks their own ids', async () => {
		const [apple] = await stockRepository.findByIsins(db, ['US0378331005']);
		const originalId = apple.id;
		const newIsins = Array.from(
			{ length: 501 },
			(_, i) => `NEWSTK${String(i + 1).padStart(7, '0')}`,
		);
		await stockRepository.insertMissing(
			db,
			['US0378331005', ...newIsins],
			'42',
		);
		const all = await stockRepository.findByIsins(db, [
			'US0378331005',
			...newIsins,
		]);
		expect(all).toHaveLength(502);
		const appleAfter = all.find((s) => s.isin === 'US0378331005');
		expect(appleAfter?.id).toBe(originalId);
		const newOnes = all.filter((s) => s.isin !== 'US0378331005');
		expect(newOnes).toHaveLength(501);
		expect(new Set(newOnes.map((s) => s.id)).size).toBe(501);
		for (const stock of newOnes) {
			expect(typeof stock.id).toBe('bigint');
			expect(stock.id.toString()).toMatch(/^\d{18}$/);
		}
	});

	it('T7-27 skips the database for empty bulk inserts and lookups', async () => {
		const broken = knex(config);
		try {
			expect(await orderLineRepository.insertMany(broken, [])).toEqual([]);
			expect(await orderLineRepository.findByOrderIds(broken, '1', [])).toEqual(
				[],
			);
			expect(
				await stockRepository.insertMissing(broken, [], '42'),
			).toBeUndefined();
			expect(await stockRepository.findByIsins(broken, [])).toEqual([]);
		} finally {
			await broken.destroy();
		}
	});

	it('T7-28 inserts single lines and reads exact bigint ids with stock details', async () => {
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		const order = await orderRepository.insert(db, {
			user_id: '32',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t1,
			created_at: t1,
		});
		const line1 = await orderLineRepository.insert(
			db,
			lineFor({ orderId: order.id, userId: '32', stock: aapl }),
		);
		const line2 = await orderLineRepository.insert(
			db,
			lineFor({ orderId: order.id, userId: '32', stock: tsla }),
		);
		const rows = await orderLineRepository.findByOrderIds(db, '32', [order.id]);
		expect(rows).toHaveLength(2);
		expect(rows[0].id < rows[1].id).toBe(true);
		for (const row of rows) {
			expect(typeof row.id).toBe('bigint');
			expect(typeof row.order_id).toBe('bigint');
			expect(typeof row.stock_id).toBe('bigint');
			expect(row.order_id).toBe(order.id);
		}
		// Ids are random within a millisecond, so match rows by id, not position.
		const forLine1 = rows.find((r) => r.id === line1.id);
		const forLine2 = rows.find((r) => r.id === line2.id);
		expect(forLine1?.stock_id).toBe(aapl);
		expect(forLine1?.ticker).toBe('AAPL');
		expect(forLine2?.stock_id).toBe(tsla);
		expect(forLine2?.ticker).toBe('TSLA');
	});

	it('T7-29 rolls back a stock, order and order lines in a cancelled transaction', async () => {
		const aapl = await stockId('US0378331005');
		const trx = await db.transaction();
		let order: Order;
		try {
			await stockRepository.insertMissing(trx, ['TRXNEWISIN01'], '55');
			expect(
				await stockRepository.findByIsins(trx, ['TRXNEWISIN01']),
			).toHaveLength(1);
			order = await orderRepository.insert(trx, {
				user_id: '55',
				side: 'BUY',
				amount: '100.00',
				quantity_precision: 2,
				execute_at: t1,
				created_at: t1,
			});
			await orderLineRepository.insertMany(trx, [
				lineFor({ orderId: order.id, userId: '55', stock: aapl }),
			]);
		} finally {
			await trx.rollback();
		}
		expect(await stockRepository.findByIsins(db, ['TRXNEWISIN01'])).toEqual([]);
		expect(await orderRepository.findById(db, order.id)).toBeUndefined();
		expect(await orderRepository.findByUser(db, '55', 20, 0)).toEqual([]);
		expect(
			await orderLineRepository.findByOrderIds(db, '55', [order.id]),
		).toEqual([]);
	});

	it('T7-30 wraps every repository failure in a 500 AppError with its own code', async () => {
		const broken = knex(config);
		try {
			const cases: { run: () => Promise<unknown>; code: string }[] = [
				{
					run: () => orderRepository.findByUser(broken, '1', 20, 0),
					code: 'OS-0000-0000-5202-000',
				},
				{
					run: () =>
						orderRepository.findById(broken, BigInt('179670150012300001')),
					code: 'OS-0000-0000-5203-000',
				},
				{
					run: () =>
						orderLineRepository.insert(
							broken,
							lineFor({
								orderId: BigInt('179670150012300001'),
								userId: '1',
								stock: BigInt('1'),
							}),
						),
					code: 'OS-0000-0000-5104-000',
				},
				{
					run: () =>
						orderLineRepository.insertMany(broken, [
							lineFor({
								orderId: BigInt('179670150012300001'),
								userId: '1',
								stock: BigInt('1'),
							}),
						]),
					code: 'OS-0000-0000-5101-000',
				},
				{
					run: () =>
						orderLineRepository.findByOrderIds(broken, '1', [
							BigInt('179670150012300001'),
						]),
					code: 'OS-0000-0000-5103-000',
				},
				{
					run: () =>
						stockRepository.insertMissing(broken, ['INE002A01018'], '42'),
					code: 'OS-0000-0000-5001-000',
				},
				{
					run: () => stockRepository.findByIsins(broken, ['US0378331005']),
					code: 'OS-0000-0000-5002-000',
				},
			];
			for (const { run, code } of cases) {
				const err = await appErrorOf(run());
				expect(err.status).toBe(500);
				expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
				expect(err.code).toBe(code);
				const cause = err.cause as { name?: string; message?: string };
				expect(cause.name).toBe('SqliteError');
				expect(cause.message).toContain('no such table');
			}
		} finally {
			await broken.destroy();
		}
	});

	it('T7-31 gives all three tables default timestamp columns that read back non-null', async () => {
		const order = await orderRepository.insert(db, {
			user_id: '31',
			side: 'BUY',
			amount: '100.00',
			quantity_precision: 2,
			execute_at: t1,
			created_at: t1,
		});
		const aapl = await stockId('US0378331005');
		await orderLineRepository.insert(
			db,
			lineFor({ orderId: order.id, userId: '31', stock: aapl }),
		);
		for (const table of [
			TableName.STOCKS,
			TableName.ORDERS,
			TableName.ORDER_LINES,
		]) {
			const info = await db.raw<
				{ name: string; type: string; notnull: number; dflt_value: unknown }[]
			>(`PRAGMA table_info('${table}')`);
			for (const col of ['created_at', 'updated_at']) {
				const column = info.find((c) => c.name === col);
				expect(column?.type).toBe('datetime');
				expect(column?.notnull).toBe(1);
				expect(column?.dflt_value).toBe('CURRENT_TIMESTAMP');
			}
		}
		const [apple] = await stockRepository.findByIsins(db, ['US0378331005']);
		expect(apple).toBeDefined();
		const foundOrder = await orderRepository.findById(db, order.id);
		expect(foundOrder).toBeDefined();
		const lines = await orderLineRepository.findByOrderIds(db, '31', [
			order.id,
		]);
		expect(lines).toHaveLength(1);
		// toBeDefined rules out undefined (which not.toBeNull alone would accept).
		for (const value of [
			apple.created_at,
			apple.updated_at,
			foundOrder?.created_at,
			foundOrder?.updated_at,
			lines[0].created_at,
			lines[0].updated_at,
		]) {
			expect(value).toBeDefined();
			expect(value).not.toBeNull();
		}
	});
});
