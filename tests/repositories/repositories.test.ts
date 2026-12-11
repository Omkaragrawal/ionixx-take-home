import knex, { type Knex } from 'knex';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import config from 'database/config';
import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { orderLineRepository } from 'repositories/orderLineRepository';
import { stockRepository } from 'repositories/stockRepository';
import type { OrderLineInsert } from 'types/database/orderLine';
import { TableName } from 'types/enums/tableName';

const o1 = BigInt('179670150012300001');
const o2 = BigInt('179670150012300002');
const o3 = BigInt('179670150012300003');
const t1 = DateTime.fromISO('2026-01-01T00:00:00.000Z').toJSDate();
const t2 = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();

describe('repositories (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Reset between tests: they insert overlapping isins and order lines.
	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
	});

	const stockId = async (isin: string): Promise<number> => {
		const row = await db(TableName.STOCKS).where('isin', isin).first();
		if (!row) {
			throw new Error(`seeded stock ${isin} not found`);
		}
		return row.id;
	};

	const lineFor = (opts: {
		orderId: bigint;
		userId: string;
		stock: number;
		createdAt: Date;
	}): OrderLineInsert => ({
		order_id: opts.orderId,
		user_id: opts.userId,
		stock_id: opts.stock,
		side: 'BUY',
		order_amount: '100.00',
		quantity_precision: 2,
		weight: '100.0000',
		price: '100.0000',
		target_amount: '100.00000000',
		quantity: '1.00000000',
		amount: '100.000000000000',
		execute_at: opts.createdAt,
		created_at: opts.createdAt,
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

	// o1 (2 lines) and o2 (1 line) for user '1'; o3 (1 line) for user '2'.
	const insertPagingFixture = async (): Promise<void> => {
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: o1, userId: '1', stock: aapl, createdAt: t1 }),
			lineFor({ orderId: o1, userId: '1', stock: tsla, createdAt: t1 }),
			lineFor({ orderId: o2, userId: '1', stock: aapl, createdAt: t2 }),
			lineFor({ orderId: o3, userId: '2', stock: aapl, createdAt: t1 }),
		]);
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
		await insertPagingFixture();
		const ids = await orderLineRepository.findOrderIds(db, '1', 20, 0);
		expect(ids).toHaveLength(2);
		expect(ids[0]).toBe(o2);
		expect(ids[1]).toBe(o1);
	});

	it('T6-12 pages order ids with limit and offset', async () => {
		await insertPagingFixture();
		const ids = await orderLineRepository.findOrderIds(db, '1', 1, 1);
		expect(ids).toHaveLength(1);
		expect(ids[0]).toBe(o1);
	});

	it('T6-13 fetches only the user order lines with each stock isin and ticker', async () => {
		await insertPagingFixture();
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
		const aapl = await stockId('US0378331005');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: o1, userId: '1', stock: aapl, createdAt: t1 }),
		]);
		const ids = await orderLineRepository.findOrderIds(db, '1', 20, 0);
		expect(ids).toEqual([o1]);
		expect(typeof ids[0]).toBe('bigint');
		expect(ids[0]).toBe(BigInt('179670150012300001'));
		const rows = await orderLineRepository.findByOrderIds(db, '1', [o1]);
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
		const aapl = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const row: OrderLineInsert = {
			order_id: BigInt('179670150012300010'),
			user_id: '10',
			stock_id: aapl,
			side: 'BUY',
			order_amount: '100.00',
			quantity_precision: 2,
			weight: '100.0000',
			price: '100.0000',
			target_amount: '100.00000000',
			quantity: '1.00000000',
			amount: '100.000000000000',
			execute_at: ts,
			created_at: ts,
		};
		await orderLineRepository.insertMany(db, []);
		await orderLineRepository.insertMany(db, [row]);
		const rows = await orderLineRepository.findByOrderIds(db, '10', [
			BigInt('179670150012300010'),
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0].order_id).toBe(BigInt('179670150012300010'));
		expect(rows[0].side).toBe('BUY');
		expect(rows[0].order_amount).toBe(100);
		expect(rows[0].quantity_precision).toBe(2);
		expect(rows[0].weight).toBe(100);
		expect(rows[0].price).toBe(100);
		expect(rows[0].target_amount).toBe(100);
		expect(rows[0].quantity).toBe(1);
		expect(rows[0].amount).toBe(100);
		expect(rows[0].isin).toBe('US0378331005');
		expect(rows[0].ticker).toBe('AAPL');
	});

	it('T6-23 rolls back a stock and order line written inside a cancelled transaction', async () => {
		const aapl = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const row = lineFor({
			orderId: BigInt('179670150012300055'),
			userId: '55',
			stock: aapl,
			createdAt: ts,
		});
		const trx = await db.transaction();
		try {
			await stockRepository.insertMissing(trx, ['TRXNEWISIN01'], '42');
			await orderLineRepository.insertMany(trx, [row]);
			const inside = await stockRepository.findByIsins(trx, ['TRXNEWISIN01']);
			expect(inside).toHaveLength(1);
			expect(inside[0].isin).toBe('TRXNEWISIN01');
		} finally {
			await trx.rollback();
		}
		expect(await stockRepository.findByIsins(db, ['TRXNEWISIN01'])).toEqual([]);
		expect(
			await orderLineRepository.findOrderIds(db, row.user_id, 20, 0),
		).toEqual([]);
	});

	it('T6-24 orders same-time orders by id desc and pages past the end to empty', async () => {
		const aapl = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();
		const oA = BigInt('179670150012300001');
		const oB = BigInt('179670150012300002');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: oA, userId: '77', stock: aapl, createdAt: ts }),
			lineFor({ orderId: oB, userId: '77', stock: aapl, createdAt: ts }),
		]);
		expect(await orderLineRepository.findOrderIds(db, '77', 20, 0)).toEqual([
			oB,
			oA,
		]);
		expect(await orderLineRepository.findOrderIds(db, '77', 20, 5)).toEqual([]);
		expect(await orderLineRepository.findOrderIds(db, '78', 20, 0)).toEqual([]);
	});

	it('T6-25 returns empty for no ids and keeps line order for near-equal order ids', async () => {
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		const ts = DateTime.fromISO('2026-01-02T00:00:00.000Z').toJSDate();
		const oLocal1 = BigInt('179670150012300001');
		const oLocal2 = BigInt('179670150012300002');
		await orderLineRepository.insertMany(db, [
			lineFor({ orderId: oLocal1, userId: '88', stock: aapl, createdAt: ts }),
			lineFor({ orderId: oLocal1, userId: '88', stock: tsla, createdAt: ts }),
			lineFor({ orderId: oLocal2, userId: '88', stock: aapl, createdAt: ts }),
		]);
		expect(await orderLineRepository.findByOrderIds(db, '88', [])).toEqual([]);
		const rows = await orderLineRepository.findByOrderIds(db, '88', [
			oLocal1,
			oLocal2,
		]);
		expect(rows).toHaveLength(3);
		expect(rows[0].id).toBeLessThan(rows[1].id);
		expect(rows[1].id).toBeLessThan(rows[2].id);
		expect(rows[0].ticker).toBe('AAPL');
		expect(rows[0].order_id).toBe(oLocal1);
		expect(rows[1].ticker).toBe('TSLA');
		expect(rows[1].order_id).toBe(oLocal1);
		expect(rows[2].order_id).toBe(oLocal2);
		expect(oLocal1).not.toBe(oLocal2);
	});

	it('T6-26 wraps a database failure in a 500 AppError with the function location code', async () => {
		const aapl = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const validRow = lineFor({
			orderId: BigInt('179670150012300001'),
			userId: '1',
			stock: aapl,
			createdAt: ts,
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
					run: () => orderLineRepository.insertMany(broken, [validRow]),
					code: 'OS-0000-0000-5101-000',
				},
				{
					run: () => orderLineRepository.findOrderIds(broken, '1', 20, 0),
					code: 'OS-0000-0000-5102-000',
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
		const ts = DateTime.fromISO('2026-01-03T00:00:00.000Z').toJSDate();
		const lines = stocks.map((stock) =>
			lineFor({ orderId, userId: '42', stock: stock.id, createdAt: ts }),
		);
		await orderLineRepository.insertMany(db, lines);
		expect(await stockRepository.findByIsins(db, isins)).toHaveLength(501);
		const rows = await orderLineRepository.findByOrderIds(db, '42', [orderId]);
		expect(rows).toHaveLength(501);
		expect(rows.every((r) => r.order_id === orderId)).toBe(true);
	});

	it('T6-30 returns the inserted order lines ordered by id with exact bigint order ids', async () => {
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		const orderId = BigInt('179670150012300031');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const rows: OrderLineInsert[] = [
			{
				...lineFor({ orderId, userId: '31', stock: aapl, createdAt: ts }),
				weight: '60.0000',
			},
			{
				...lineFor({ orderId, userId: '31', stock: tsla, createdAt: ts }),
				weight: '40.0000',
			},
		];
		const saved = await orderLineRepository.insertMany(db, rows);
		expect(saved).toHaveLength(2);
		expect(saved[0].id).toBeLessThan(saved[1].id);
		expect(typeof saved[0].id).toBe('number');
		expect(typeof saved[1].id).toBe('number');
		for (const line of saved) {
			expect(typeof line.order_id).toBe('bigint');
			expect(line.order_id).toBe(BigInt('179670150012300031'));
			expect(line.user_id).toBe('31');
		}
		expect(saved[0].stock_id).toBe(aapl);
		expect(saved[0].weight).toBe(60);
		expect(saved[1].stock_id).toBe(tsla);
		expect(saved[1].weight).toBe(40);
		expect(await orderLineRepository.insertMany(db, [])).toEqual([]);
	});

	it('T6-31 inserts one order line and returns it', async () => {
		const aapl = await stockId('US0378331005');
		const orderId = BigInt('179670150012300032');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const row = lineFor({ orderId, userId: '32', stock: aapl, createdAt: ts });
		const saved = await orderLineRepository.insert(db, row);
		expect(Array.isArray(saved)).toBe(false);
		expect(typeof saved.id).toBe('number');
		expect(typeof saved.order_id).toBe('bigint');
		expect(saved.order_id).toBe(BigInt('179670150012300032'));
		expect(saved.side).toBe('BUY');
		expect(saved.amount).toBe(100);
		const rows = await orderLineRepository.findByOrderIds(db, '32', [orderId]);
		expect(rows).toHaveLength(1);
		expect(rows[0].id).toBe(saved.id);
	});

	it('T6-32 wraps an insert failure in a 500 AppError with the orderLineInsert code', async () => {
		const aapl = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate();
		const row = lineFor({
			orderId: BigInt('179670150012300032'),
			userId: '32',
			stock: aapl,
			createdAt: ts,
		});
		const broken = knex(config);
		try {
			const err = await appErrorOf(orderLineRepository.insert(broken, row));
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

	// Not a sheet row: proves db(TableName.X) stays typed (an unknown column is a type error).
	it('keeps a TableName-based query typed against its literal key', async () => {
		const row = await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.first();
		// @ts-expect-error a column that is not on the typed Stock row is rejected
		expect(row?.notAStockColumn).toBeUndefined();
	});

	it('T6-33 fails safely when insert returns no rows', async () => {
		// Stub whose RETURNING gives [], to hit insert's guard.
		const stub = ((): {
			insert: () => { returning: () => Promise<never[]> };
		} => ({
			insert: () => ({ returning: () => Promise.resolve([]) }),
		})) as unknown as Knex;
		const row = lineFor({
			orderId: BigInt('179670150012300033'),
			userId: '33',
			stock: 1,
			createdAt: DateTime.fromISO('2026-01-01T10:00:00.000Z').toJSDate(),
		});
		const err = await appErrorOf(orderLineRepository.insert(stub, row));
		expect(err.status).toBe(500);
		expect(err.errorCode).toBe(ErrorCodes.INTERNAL);
		expect(err.code).toBe('OS-0000-0000-5104-000');
		expect(err.detail).toBeUndefined();
	});
});
