import knex from 'knex';
import { DateTime } from 'luxon';
import pg from 'pg';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import config, { parseInt8 } from 'database/config';
import { db } from 'database/index';
import { up as createStocks } from 'database/migrations/20261206223814_create_stocks';
import { up as createOrderLines } from 'database/migrations/20261207120000_create_order_lines';
import type { OrderLineInsert } from 'types/database/orderLine';
import type { StockInsert, StockUpdate } from 'types/database/stock';
import { TableName } from 'types/enums/tableName';

describe('database config (no connection)', () => {
	const loadConfig = async (): Promise<{
		client?: string;
		connection?: { filename?: string };
		pool?: { min: number; max: number };
	}> => {
		vi.resetModules();
		const mod = await import('database/config');
		return mod.default as unknown as {
			client?: string;
			connection?: { filename?: string };
			pool?: { min: number; max: number };
		};
	};

	it('T5-05 parses an 18-digit int8 string to an exact bigint', () => {
		const result = parseInt8('179670150012300001');
		expect(result).toBe(BigInt('179670150012300001'));
		expect(typeof result).toBe('bigint');
	});

	it('T5-09 parses zero and the max int8 without losing digits', () => {
		expect(parseInt8('0')).toBe(BigInt('0'));
		expect(parseInt8('9223372036854775807')).toBe(
			BigInt('9223372036854775807'),
		);
	});

	it('T5-26 forces an in-memory database for tests regardless of the shell', () => {
		const cfg = config as unknown as {
			connection?: { filename?: string };
			pool?: { min: number; max: number };
		};
		expect(cfg.connection?.filename).toBe(':memory:');
		expect(cfg.pool).toEqual({ min: 1, max: 1 });
	});

	it('T5-06 defaults to an in-memory database with a single-connection pool', async () => {
		const original = process.env;
		process.env = { ...original, DB_CLIENT: 'sqlite' };
		delete process.env.SQLITE_FILE;
		try {
			const cfg = await loadConfig();
			expect(cfg.client).toBe('better-sqlite3');
			expect(cfg.connection?.filename).toBe(':memory:');
			expect(cfg.pool).toEqual({ min: 1, max: 1 });
		} finally {
			process.env = original;
			vi.resetModules();
		}
	});

	it('T5-07 treats a blank SQLITE_FILE as in-memory', async () => {
		const original = process.env;
		process.env = { ...original, DB_CLIENT: 'sqlite', SQLITE_FILE: '' };
		try {
			const cfg = await loadConfig();
			expect(cfg.connection?.filename).toBe(':memory:');
			expect(cfg.pool).toEqual({ min: 1, max: 1 });
		} finally {
			process.env = original;
			vi.resetModules();
		}
	});

	it('T5-08 uses the given SQLITE_FILE and skips the in-memory pool', async () => {
		const original = process.env;
		process.env = {
			...original,
			DB_CLIENT: 'sqlite',
			SQLITE_FILE: './custom.sqlite3',
		};
		try {
			const cfg = await loadConfig();
			expect(cfg.connection?.filename).toBe('./custom.sqlite3');
			expect(cfg.pool).toBeUndefined();
		} finally {
			process.env = original;
			vi.resetModules();
		}
	});

	it('T5-24 registers the int8 parser for OID 20 under pg, keeping NUMERIC', async () => {
		const original = process.env;
		const readParser = (oid: number): ((value: string) => unknown) => {
			// eslint-disable-next-line @typescript-eslint/no-unsafe-return -- @types/pg types the type parser return as any
			return pg.types.getTypeParser(oid, 'text');
		};
		const origInt8 = readParser(20);
		const origNumeric = readParser(1700);
		process.env = { ...original, DB_CLIENT: 'pg' };
		vi.resetModules();
		try {
			await import('database/config');
			expect(readParser(20)('179670150012300001')).toBe(
				BigInt('179670150012300001'),
			);
			expect(readParser(1700)('33.327')).toBe(33.327);
		} finally {
			pg.types.setTypeParser(20, 'text', origInt8);
			pg.types.setTypeParser(1700, 'text', origNumeric);
			process.env = original;
			vi.resetModules();
		}
	});

	it('rejects non-Date timestamps on the write types (compile-time)', () => {
		const insertNumber: StockInsert = {
			company_name: 'A',
			ticker: 'A',
			isin: 'A',
			// @ts-expect-error a timestamp write must be a Date, not epoch ms
			last_ticker_at: 0,
		};
		const insertNull: StockInsert = {
			company_name: 'A',
			ticker: 'A',
			isin: 'A',
			// @ts-expect-error last_ticker_at is NOT NULL; a write cannot pass null
			last_ticker_at: null,
		};
		const badUpdate: StockUpdate = {
			// @ts-expect-error a timestamp write must be a Date, not epoch ms
			updated_at: 0,
		};
		expect(insertNumber).toBeDefined();
		expect(insertNull).toBeDefined();
		expect(badUpdate).toBeDefined();
	});
});

describe('postgres migration DDL (no connection)', () => {
	it('T5-27 declares wide decimal columns and an unchecked varchar(10) side on Postgres', async () => {
		const pgKnex = knex({ client: 'pg' });
		const client = pgKnex.client as unknown as {
			acquireConnection: () => Promise<unknown>;
			releaseConnection: () => Promise<void>;
			_query: (connection: unknown, obj: { sql: string }) => Promise<unknown>;
			processResponse: (obj: unknown) => unknown;
		};
		const collected: string[] = [];
		const spies = [
			vi.spyOn(client, 'acquireConnection').mockResolvedValue({}),
			vi.spyOn(client, 'releaseConnection').mockResolvedValue(),
			vi.spyOn(client, '_query').mockImplementation((_connection, obj) => {
				collected.push(obj.sql);
				return Promise.resolve(obj);
			}),
			// The stubbed _query returns no pg response, so skip the dialect's parsing of it.
			vi.spyOn(client, 'processResponse').mockReturnValue(undefined),
		];
		try {
			await createStocks(pgKnex);
			await createOrderLines(pgKnex);
		} finally {
			for (const spy of spies) {
				spy.mockRestore();
			}
			await pgKnex.destroy();
		}
		const ddl = (table: string): string | undefined =>
			collected.find((sql) => sql.startsWith(`create table "${table}"`));
		expect(ddl(TableName.STOCKS)).toContain('"price" decimal(17, 4)');
		expect(ddl(TableName.ORDER_LINES)).toContain('"price" decimal(17, 4)');
		expect(ddl(TableName.ORDER_LINES)).toContain(
			'"target_amount" decimal(21, 8)',
		);
		expect(ddl(TableName.ORDER_LINES)).toContain('"amount" decimal(26, 12)');
		expect(ddl(TableName.ORDER_LINES)).toContain('"side" varchar(10)');
		expect(ddl(TableName.ORDER_LINES)).not.toMatch(/check/i);
	});
});

describe('schema, seed and order lines (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Each test starts from a freshly seeded database: tests insert overlapping
	// ISINs and order lines, so state must not leak between them.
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

	const makeValidLine = (id: number, ts: Date): OrderLineInsert => ({
		order_id: BigInt('179670150012300001'),
		user_id: '42',
		stock_id: id,
		side: 'BUY',
		order_amount: '1000.00',
		quantity_precision: 2,
		weight: '33.3270',
		price: '100.00',
		target_amount: '333.270000',
		quantity: '3.33270000',
		amount: '333.2700000000',
		execute_at: ts,
		created_at: ts,
	});

	const insertStock = async (row: Record<string, unknown>): Promise<void> => {
		await db(TableName.STOCKS).insert(row as StockInsert);
	};

	const insertOrderLine = async (
		row: Record<string, unknown>,
	): Promise<void> => {
		await db(TableName.ORDER_LINES).insert(row as OrderLineInsert);
	};

	// Capture a query's rejection so a test can assert both its SQLite code and a
	// message substring without an asymmetric matcher (which types as `any`).
	const rejectionOf = async (
		action: Promise<void>,
	): Promise<{ code?: string; message?: string }> => {
		try {
			await action;
		} catch (error) {
			return error as { code?: string; message?: string };
		}
		throw new Error('expected the query to reject');
	};

	const indexesWithColumns = async (
		table: string,
	): Promise<{ unique: number; columns: string[] }[]> => {
		const list = await db.raw<{ name: string; unique: number }[]>(
			`PRAGMA index_list('${table}')`,
		);
		const result: { unique: number; columns: string[] }[] = [];
		for (const idx of list) {
			const info = await db.raw<{ name: string }[]>(
				`PRAGMA index_info('${idx.name}')`,
			);
			result.push({ unique: idx.unique, columns: info.map((c) => c.name) });
		}
		return result;
	};

	it('T5-01 seeds two stocks priced at 100', async () => {
		const rows = await db(TableName.STOCKS)
			.select('isin', 'price')
			.orderBy('isin');
		expect(rows).toEqual([
			{ isin: 'US0378331005', price: 100 },
			{ isin: 'US88160R1014', price: 100 },
		]);
	});

	it('T5-02 keeps the seed idempotent', async () => {
		await db.seed.run();
		const [{ n }] = await db(TableName.STOCKS).count({ n: '*' });
		expect(Number(n)).toBe(2);
	});

	it('T5-03 rejects a duplicate isin', async () => {
		const err = await rejectionOf(
			insertStock({ isin: 'US0378331005', ticker: 'X', company_name: 'X' }),
		);
		expect(err.code).toBe('SQLITE_CONSTRAINT_UNIQUE');
		expect(err.message).toContain(
			`UNIQUE constraint failed: ${TableName.STOCKS}.isin`,
		);
	});

	it('T5-04 creates the order_lines table', async () => {
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(true);
	});

	it('T5-10 defaults a stock price to 100', async () => {
		await db(TableName.STOCKS).insert({
			isin: 'INE002A01018',
			ticker: 'RELIANCE',
			company_name: 'Reliance Industries',
		});
		const row = await db(TableName.STOCKS)
			.where('isin', 'INE002A01018')
			.first();
		expect(row?.price).toBe(100);
	});

	it('T5-11 stores a provided price instead of the default', async () => {
		await db(TableName.STOCKS).insert({
			isin: 'INE002A01018',
			ticker: 'RELIANCE',
			company_name: 'Reliance Industries',
			price: 2450.55,
		});
		const row = await db(TableName.STOCKS)
			.where('isin', 'INE002A01018')
			.first();
		expect(row?.price).toBe(2450.55);
	});

	it('T5-12 stores a 50-char ticker and the creating user id', async () => {
		const long = 'X'.repeat(50);
		await db(TableName.STOCKS).insert({
			isin: long,
			ticker: long,
			company_name: 'Fifty Characters',
			created_by_user_id: '1234567890',
		});
		const row = await db(TableName.STOCKS).where('isin', long).first();
		expect(row?.isin).toBe(long);
		expect(row?.ticker).toBe(long);
		expect(row?.created_by_user_id).toBe('1234567890');
		const apple = await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.first();
		expect(apple?.created_by_user_id).toBeNull();
		const info = await db.raw<{ name: string; type: string }[]>(
			`PRAGMA table_info('${TableName.STOCKS}')`,
		);
		expect(info.find((c) => c.name === 'ticker')?.type).toBe('varchar(50)');
		expect(info.find((c) => c.name === 'created_by_user_id')?.type).toBe(
			'varchar(10)',
		);
	});

	it('T5-13 ignores an onConflict insert for an existing isin', async () => {
		await db(TableName.STOCKS)
			.insert({
				isin: 'US0378331005',
				ticker: 'DUP',
				company_name: 'Dup',
				price: 999,
			})
			.onConflict('isin')
			.ignore();
		expect(await db(TableName.STOCKS)).toHaveLength(2);
		const apple = await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.first();
		expect(apple?.ticker).toBe('AAPL');
		expect(apple?.price).toBe(100);
	});

	it('T5-14 re-seeding does not overwrite user changes', async () => {
		await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.update({ price: 250 });
		await db(TableName.STOCKS).insert({
			isin: 'INE002A01018',
			ticker: 'RELIANCE',
			company_name: 'Reliance Industries',
		});
		await db.seed.run();
		expect(await db(TableName.STOCKS)).toHaveLength(3);
		const reliance = await db(TableName.STOCKS)
			.where('isin', 'INE002A01018')
			.first();
		expect(reliance).toBeDefined();
		const apple = await db(TableName.STOCKS)
			.where('isin', 'US0378331005')
			.first();
		expect(apple?.price).toBe(250);
	});

	it('T5-15 rejects an explicit null price', async () => {
		const err = await rejectionOf(
			insertStock({
				isin: 'INE002A01018',
				ticker: 'RELIANCE',
				company_name: 'Reliance',
				price: null,
			}),
		);
		expect(err.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
		expect(err.message).toContain(
			`NOT NULL constraint failed: ${TableName.STOCKS}.price`,
		);
	});

	it('T5-16 stores a full BUY order line with matching timestamps', async () => {
		const id = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const inserted = await db(TableName.ORDER_LINES).insert(
			makeValidLine(id, ts),
		);
		expect(inserted).toHaveLength(1);
		expect(typeof inserted[0]).toBe('number');
		const row = await db(TableName.ORDER_LINES)
			.where('id', inserted[0])
			.first();
		expect(row?.user_id).toBe('42');
		expect(row?.side).toBe('BUY');
		expect(row?.order_amount).toBe(1000);
		expect(row?.quantity_precision).toBe(2);
		expect(row?.weight).toBe(33.327);
		expect(row?.price).toBe(100);
		expect(row?.target_amount).toBe(333.27);
		expect(row?.quantity).toBe(3.3327);
		expect(row?.amount).toBe(333.27);
		expect(row?.execute_at).toBe(1796637600000);
		expect(row?.created_at).toBe(1796637600000);
	});

	it('T5-17 stores multiple SELL lines under one order id', async () => {
		const aapl = await stockId('US0378331005');
		const tsla = await stockId('US88160R1014');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const orderId = BigInt('179670150012300002');
		const base = makeValidLine(aapl, ts);
		const first = await db(TableName.ORDER_LINES).insert({
			...base,
			order_id: orderId,
			user_id: '7',
			side: 'SELL',
			stock_id: aapl,
		});
		const second = await db(TableName.ORDER_LINES).insert({
			...base,
			order_id: orderId,
			user_id: '7',
			side: 'SELL',
			stock_id: tsla,
		});
		expect(typeof first[0]).toBe('number');
		expect(typeof second[0]).toBe('number');
		expect(first[0]).not.toBe(second[0]);
		const rows = await db(TableName.ORDER_LINES).where('order_id', orderId);
		expect(rows).toHaveLength(2);
		expect(rows.every((r) => r.side === 'SELL' && r.user_id === '7')).toBe(
			true,
		);
	});

	it('T5-18 has the 14 expected columns and no market_open', async () => {
		const columns = [
			'id',
			'order_id',
			'user_id',
			'stock_id',
			'side',
			'order_amount',
			'quantity_precision',
			'weight',
			'price',
			'target_amount',
			'quantity',
			'amount',
			'execute_at',
			'created_at',
		];
		for (const col of columns) {
			expect(await db.schema.hasColumn(TableName.ORDER_LINES, col)).toBe(true);
		}
		expect(
			await db.schema.hasColumn(TableName.ORDER_LINES, 'market_open'),
		).toBe(false);
	});

	it('T5-19 creates the unique isin index and order_lines indexes', async () => {
		const stocksIdx = await indexesWithColumns(TableName.STOCKS);
		expect(stocksIdx).toContainEqual({ unique: 1, columns: ['isin'] });
		const orderLinesIdx = await indexesWithColumns(TableName.ORDER_LINES);
		expect(orderLinesIdx).toContainEqual({
			unique: 0,
			columns: ['user_id', 'created_at'],
		});
		expect(orderLinesIdx).toContainEqual({ unique: 0, columns: ['order_id'] });
	});

	it('T5-20 keeps small decimal fractions in quantity and amount', async () => {
		const id = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const inserted = await db(TableName.ORDER_LINES).insert({
			...makeValidLine(id, ts),
			quantity: '0.12345678',
			amount: '12.3456789012',
		});
		const row = await db(TableName.ORDER_LINES)
			.where('id', inserted[0])
			.first();
		expect(row?.quantity).toBe(0.12345678);
		expect(row?.amount).toBe(12.3456789012);
	});

	it('T5-21 accepts a side outside BUY and SELL because only code restricts it', async () => {
		const id = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const hold: OrderLineInsert = {
			...makeValidLine(id, ts),
			// @ts-expect-error side is typed Side ('BUY' | 'SELL'); the database does not restrict it
			side: 'HOLD',
		};
		const inserted = await db(TableName.ORDER_LINES).insert(hold);
		const row = await db(TableName.ORDER_LINES)
			.where('id', inserted[0])
			.first();
		expect(row?.side).toBe('HOLD');
		const info = await db.raw<{ name: string; type: string }[]>(
			`PRAGMA table_info('${TableName.ORDER_LINES}')`,
		);
		expect(info.find((c) => c.name === 'side')?.type).toBe('varchar(10)');
	});

	it('T5-22 rejects an order line missing any required column', async () => {
		const id = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const valid = makeValidLine(id, ts);
		const required = [
			'order_id',
			'user_id',
			'stock_id',
			'side',
			'order_amount',
			'quantity_precision',
			'weight',
			'price',
			'target_amount',
			'quantity',
			'amount',
			'execute_at',
			'created_at',
		];
		for (const col of required) {
			const broken: Record<string, unknown> = { ...valid, [col]: null };
			const err = await rejectionOf(insertOrderLine(broken));
			expect(err.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
			expect(err.message).toContain(
				`NOT NULL constraint failed: ${TableName.ORDER_LINES}.${col}`,
			);
		}
	});

	it('T5-25 surfaces the real NOT NULL error for a bigint order id', async () => {
		const id = await stockId('US0378331005');
		const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();
		const broken: Record<string, unknown> = {
			...makeValidLine(id, ts),
			user_id: null,
		};
		let caught: unknown;
		try {
			await insertOrderLine(broken);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(Error);
		const err = caught as { name?: string; code?: string; message?: string };
		expect(err.name).toBe('SqliteError');
		expect(err.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
		expect(err.message).toContain(
			`NOT NULL constraint failed: ${TableName.ORDER_LINES}.user_id`,
		);
		expect(err.message).not.toContain('str.replace');
	});

	it('T5-23 rolls the migration back and forward cleanly', async () => {
		await db.migrate.rollback();
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(false);
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(false);
		await db.migrate.latest();
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(true);
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(true);
		await db.seed.run();
		expect(await db(TableName.STOCKS)).toHaveLength(2);
	});
});
