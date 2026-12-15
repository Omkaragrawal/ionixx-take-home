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
import { up as createOrders } from 'database/migrations/20261207110000_create_orders';
import { up as createOrderLines } from 'database/migrations/20261207120000_create_order_lines';
import { createId } from 'tools/id';
import type { OrderInsert } from 'types/database/order';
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
			id: createId(),
			company_name: 'A',
			ticker: 'A',
			isin: 'A',
			// @ts-expect-error a timestamp write must be a Date, not epoch ms
			last_ticker_at: 0,
		};
		const insertNull: StockInsert = {
			id: createId(),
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
	const collectDdl = async (): Promise<
		(table: string) => string | undefined
	> => {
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
			await createOrders(pgKnex);
			await createOrderLines(pgKnex);
		} finally {
			for (const spy of spies) {
				spy.mockRestore();
			}
			await pgKnex.destroy();
		}
		return (table) =>
			collected.find((sql) => sql.startsWith(`create table "${table}"`));
	};

	it('T5-27 declares wide decimal columns and an unchecked varchar(10) side on Postgres', async () => {
		const ddl = await collectDdl();
		expect(ddl(TableName.STOCKS)).toContain('"price" decimal(17, 4)');
		expect(ddl(TableName.ORDER_LINES)).toContain('"price" decimal(17, 4)');
		expect(ddl(TableName.ORDER_LINES)).toContain(
			'"target_amount" decimal(21, 8)',
		);
		expect(ddl(TableName.ORDER_LINES)).toContain('"amount" decimal(26, 12)');
		expect(ddl(TableName.ORDERS)).toContain('"side" varchar(10)');
		expect(ddl(TableName.ORDERS)).toContain('"amount" decimal(15, 2)');
		expect(ddl(TableName.ORDERS)).not.toMatch(/check/i);
		expect(ddl(TableName.ORDER_LINES)).not.toMatch(/check/i);
	});

	it('T7-16 gives all three tables bigint primary keys and slims order_lines on Postgres', async () => {
		const ddl = await collectDdl();
		const stocks = ddl(TableName.STOCKS) ?? '';
		const orders = ddl(TableName.ORDERS) ?? '';
		const orderLines = ddl(TableName.ORDER_LINES) ?? '';
		expect(stocks).toContain('"id" bigint not null');
		expect(stocks).toContain('primary key ("id")');
		expect(orders).toContain('"id" bigint not null');
		expect(orders).toContain('"amount" decimal(15, 2)');
		expect(orders).toContain('"side" varchar(10)');
		expect(orders).not.toMatch(/check/i);
		expect(orderLines).toContain('"id" bigint not null');
		expect(orderLines).toContain('"order_id" bigint not null');
		expect(orderLines).toContain('"stock_id" bigint not null');
		expect(orderLines).not.toContain('"side"');
		expect(orderLines).not.toContain('"order_amount"');
		expect(orderLines).not.toContain('"quantity_precision"');
		expect(orderLines).not.toContain('"execute_at"');
		for (const ddl of [stocks, orders, orderLines]) {
			expect(ddl).toContain(
				'"created_at" timestamptz not null default CURRENT_TIMESTAMP',
			);
			expect(ddl).toContain(
				'"updated_at" timestamptz not null default CURRENT_TIMESTAMP',
			);
		}
	});
});

describe('schema, seed and tables (in-memory sqlite)', () => {
	const ts = DateTime.fromISO('2026-12-07T10:00:00.000Z').toJSDate();

	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Each test starts from a freshly seeded database. Delete children before
	// parents: order_lines references orders and stocks, orders references nothing.
	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.ORDERS).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
	});

	const stockIdOf = async (isin: string): Promise<bigint> => {
		const rows = await db(TableName.STOCKS)
			.where('isin', isin)
			.select<{ id_text: string }[]>(db.raw('CAST(id AS TEXT) as id_text'));
		const row = rows.at(0);
		if (row === undefined) {
			throw new Error(`seeded stock ${isin} not found`);
		}
		return BigInt(row.id_text);
	};

	const insertOrder = async (
		id: bigint,
		overrides: Partial<OrderInsert> = {},
	): Promise<void> => {
		await db(TableName.ORDERS).insert({
			id,
			user_id: '42',
			side: 'BUY',
			amount: '1000.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
			...overrides,
		});
	};

	const insertStock = async (row: Record<string, unknown>): Promise<void> => {
		await db(TableName.STOCKS).insert(row as StockInsert);
	};

	const insertOrderRow = async (
		row: Record<string, unknown>,
	): Promise<void> => {
		await db(TableName.ORDERS).insert(row as OrderInsert);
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
			insertStock({
				id: createId(),
				isin: 'US0378331005',
				ticker: 'X',
				company_name: 'X',
			}),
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
		await insertStock({
			id: createId(),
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
		await insertStock({
			id: createId(),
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
		await insertStock({
			id: createId(),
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
				id: createId(),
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
		await insertStock({
			id: createId(),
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
				id: createId(),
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

	it('T5-16 stores a full BUY order line and its order with matching timestamps', async () => {
		const stockId = await stockIdOf('US0378331005');
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId, {
			user_id: '42',
			side: 'BUY',
			amount: '1000.00',
		});
		const lineId = createId();
		await insertOrderLine({
			id: lineId,
			order_id: orderId,
			user_id: '42',
			stock_id: stockId,
			weight: '33.3270',
			price: '100.0000',
			target_amount: '333.27000000',
			quantity: '3.33270000',
			amount: '333.270000000000',
		});
		const line = await db(TableName.ORDER_LINES).where('id', lineId).first();
		expect(line?.user_id).toBe('42');
		expect(line?.weight).toBe(33.327);
		expect(line?.price).toBe(100);
		expect(line?.target_amount).toBe(333.27);
		expect(line?.quantity).toBe(3.3327);
		expect(line?.amount).toBe(333.27);
		const order = await db(TableName.ORDERS).where('id', orderId).first();
		expect(order?.user_id).toBe('42');
		expect(order?.side).toBe('BUY');
		expect(order?.amount).toBe(1000);
		expect(order?.quantity_precision).toBe(2);
		expect(order?.execute_at).toBe(1796637600000);
		expect(order?.created_at).toBe(1796637600000);
	});

	it('T5-17 stores multiple SELL lines under one order id', async () => {
		const aapl = await stockIdOf('US0378331005');
		const tsla = await stockIdOf('US88160R1014');
		const orderId = BigInt('179670150012300002');
		await insertOrder(orderId, { user_id: '7', side: 'SELL' });
		await insertOrderLine({
			id: createId(),
			order_id: orderId,
			user_id: '7',
			stock_id: aapl,
			weight: '50.0000',
			price: '100.0000',
			target_amount: '50.00000000',
			quantity: '0.50000000',
			amount: '50.000000000000',
		});
		await insertOrderLine({
			id: createId(),
			order_id: orderId,
			user_id: '7',
			stock_id: tsla,
			weight: '50.0000',
			price: '100.0000',
			target_amount: '50.00000000',
			quantity: '0.50000000',
			amount: '50.000000000000',
		});
		const rows = await db(TableName.ORDER_LINES)
			.where('order_id', orderId)
			.select<{ id_text: string; user_id: string }[]>(
				'user_id',
				db.raw('CAST(id AS TEXT) as id_text'),
			);
		expect(rows).toHaveLength(2);
		const ids = rows.map((r) => BigInt(r.id_text));
		expect(ids[0]).not.toBe(ids[1]);
		expect(rows.every((r) => r.user_id === '7')).toBe(true);
	});

	it('T5-18 has the 11 expected order_lines columns and no moved columns', async () => {
		const present = [
			'id',
			'order_id',
			'user_id',
			'stock_id',
			'weight',
			'price',
			'target_amount',
			'quantity',
			'amount',
			'created_at',
			'updated_at',
		];
		for (const col of present) {
			expect(await db.schema.hasColumn(TableName.ORDER_LINES, col)).toBe(true);
		}
		const absent = [
			'side',
			'order_amount',
			'quantity_precision',
			'execute_at',
			'market_open',
		];
		for (const col of absent) {
			expect(await db.schema.hasColumn(TableName.ORDER_LINES, col)).toBe(false);
		}
	});

	it('T5-19 creates the unique isin index and the table indexes', async () => {
		const stocksIdx = await indexesWithColumns(TableName.STOCKS);
		expect(stocksIdx).toContainEqual({ unique: 1, columns: ['isin'] });
		const ordersIdx = await indexesWithColumns(TableName.ORDERS);
		expect(ordersIdx).toContainEqual({
			unique: 0,
			columns: ['user_id', 'created_at'],
		});
		const orderLinesIdx = await indexesWithColumns(TableName.ORDER_LINES);
		expect(orderLinesIdx).toContainEqual({ unique: 0, columns: ['order_id'] });
		expect(orderLinesIdx).toContainEqual({ unique: 0, columns: ['user_id'] });
	});

	it('T5-20 keeps small decimal fractions in quantity and amount', async () => {
		const stockId = await stockIdOf('US0378331005');
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId);
		const lineId = createId();
		await insertOrderLine({
			id: lineId,
			order_id: orderId,
			user_id: '42',
			stock_id: stockId,
			weight: '33.3270',
			price: '100.0000',
			target_amount: '333.27000000',
			quantity: '0.12345678',
			amount: '12.3456789012',
		});
		const row = await db(TableName.ORDER_LINES).where('id', lineId).first();
		expect(row?.quantity).toBe(0.12345678);
		expect(row?.amount).toBe(12.3456789012);
	});

	it('T5-21 accepts a side outside BUY and SELL because only code restricts it', async () => {
		const orderId = BigInt('179670150012300001');
		const hold: OrderInsert = {
			id: orderId,
			user_id: '42',
			// @ts-expect-error side is typed Side ('BUY' | 'SELL'); the database does not restrict it
			side: 'HOLD',
			amount: '1000.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
		};
		await db(TableName.ORDERS).insert(hold);
		const row = await db(TableName.ORDERS).where('id', orderId).first();
		expect(row?.side).toBe('HOLD');
		const info = await db.raw<{ name: string; type: string }[]>(
			`PRAGMA table_info('${TableName.ORDERS}')`,
		);
		expect(info.find((c) => c.name === 'side')?.type).toBe('varchar(10)');
	});

	it('T5-22 rejects an order line missing any required column', async () => {
		const stockId = await stockIdOf('US0378331005');
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId);
		const valid = {
			order_id: orderId,
			user_id: '42',
			stock_id: stockId,
			weight: '33.3270',
			price: '100.0000',
			target_amount: '333.27000000',
			quantity: '3.33270000',
			amount: '333.270000000000',
		};
		const required = [
			'order_id',
			'user_id',
			'stock_id',
			'weight',
			'price',
			'target_amount',
			'quantity',
			'amount',
		];
		for (const col of required) {
			const broken: Record<string, unknown> = {
				...valid,
				id: createId(),
				[col]: null,
			};
			const err = await rejectionOf(insertOrderLine(broken));
			expect(err.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
			expect(err.message).toContain(
				`NOT NULL constraint failed: ${TableName.ORDER_LINES}.${col}`,
			);
		}
	});

	it('T5-25 surfaces the real NOT NULL error for a bigint order id', async () => {
		const stockId = await stockIdOf('US0378331005');
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId);
		const broken: Record<string, unknown> = {
			id: createId(),
			order_id: orderId,
			user_id: null,
			stock_id: stockId,
			weight: '33.3270',
			price: '100.0000',
			target_amount: '333.27000000',
			quantity: '3.33270000',
			amount: '333.270000000000',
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

	it('T7-03 creates all three tables, orders before order_lines', async () => {
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(true);
		expect(await db.schema.hasTable(TableName.ORDERS)).toBe(true);
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(true);
		const migrations = await db('knex_migrations')
			.select<{ name: string }[]>('name')
			.orderBy('id', 'asc');
		expect(migrations.map((m) => m.name)).toEqual([
			'20261206223814_create_stocks.ts',
			'20261207110000_create_orders.ts',
			'20261207120000_create_order_lines.ts',
		]);
	});

	it('T7-04 rejects a stock, order or order line inserted without an id', async () => {
		const stockId = await stockIdOf('US0378331005');
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId);

		const stockErr = await rejectionOf(
			insertStock({ isin: 'NOIDISIN001', ticker: 'X', company_name: 'X' }),
		);
		expect(stockErr.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
		expect(stockErr.message).toContain(
			`NOT NULL constraint failed: ${TableName.STOCKS}.id`,
		);

		const orderErr = await rejectionOf(
			insertOrderRow({
				user_id: '42',
				side: 'BUY',
				amount: '100.00',
				quantity_precision: 2,
				execute_at: ts,
				created_at: ts,
			}),
		);
		expect(orderErr.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
		expect(orderErr.message).toContain(
			`NOT NULL constraint failed: ${TableName.ORDERS}.id`,
		);

		const lineErr = await rejectionOf(
			insertOrderLine({
				order_id: orderId,
				user_id: '42',
				stock_id: stockId,
				weight: '1.0000',
				price: '1.0000',
				target_amount: '1.00000000',
				quantity: '1.00000000',
				amount: '1.000000000000',
			}),
		);
		expect(lineErr.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
		expect(lineErr.message).toContain(
			`NOT NULL constraint failed: ${TableName.ORDER_LINES}.id`,
		);
	});

	it('T7-05 gives both seeded stocks the fixed ids 1 and 2', async () => {
		const rows = await db(TableName.STOCKS)
			.select<{ isin: string; id_text: string }[]>(
				'isin',
				db.raw('CAST(id AS TEXT) as id_text'),
			)
			.orderBy('isin');
		expect(rows).toHaveLength(2);
		expect(rows.map((r) => r.isin)).toEqual(['US0378331005', 'US88160R1014']);
		const ids = rows.map((r) => BigInt(r.id_text));
		expect(ids[0]).toBe(BigInt(1));
		expect(ids[1]).toBe(BigInt(2));
	});

	it('T7-06 keeps the same seeded ids on a second seed run', async () => {
		const before = await db(TableName.STOCKS)
			.select<{ isin: string; id_text: string }[]>(
				'isin',
				db.raw('CAST(id AS TEXT) as id_text'),
			)
			.orderBy('isin');
		await db.seed.run();
		const [{ n }] = await db(TableName.STOCKS).count({ n: '*' });
		expect(Number(n)).toBe(2);
		const after = await db(TableName.STOCKS)
			.select<{ isin: string; id_text: string }[]>(
				'isin',
				db.raw('CAST(id AS TEXT) as id_text'),
			)
			.orderBy('isin');
		expect(after).toEqual(before);
	});

	it('T7-07 blocks an order line whose order id does not exist', async () => {
		const stockId = await stockIdOf('US0378331005');
		const err = await rejectionOf(
			insertOrderLine({
				id: createId(),
				order_id: BigInt('999999999999999999'),
				user_id: '42',
				stock_id: stockId,
				weight: '1.0000',
				price: '1.0000',
				target_amount: '1.00000000',
				quantity: '1.00000000',
				amount: '1.000000000000',
			}),
		);
		expect(err.code).toBe('SQLITE_CONSTRAINT_FOREIGNKEY');
		expect(err.message).toContain('FOREIGN KEY constraint failed');
	});

	it('T7-15 gives orders exactly its 8 columns, its index and an unchecked side', async () => {
		const present = [
			'id',
			'user_id',
			'side',
			'amount',
			'quantity_precision',
			'execute_at',
			'created_at',
			'updated_at',
		];
		for (const col of present) {
			expect(await db.schema.hasColumn(TableName.ORDERS, col)).toBe(true);
		}
		for (const col of ['market_open', 'uninvested_remainder']) {
			expect(await db.schema.hasColumn(TableName.ORDERS, col)).toBe(false);
		}
		const ordersIdx = await indexesWithColumns(TableName.ORDERS);
		expect(ordersIdx).toContainEqual({
			unique: 0,
			columns: ['user_id', 'created_at'],
		});
		const info = await db.raw<{ name: string; type: string }[]>(
			`PRAGMA table_info('${TableName.ORDERS}')`,
		);
		expect(info.find((c) => c.name === 'side')?.type).toBe('varchar(10)');
		const holdId = createId();
		await insertOrderRow({
			id: holdId,
			user_id: '42',
			side: 'HOLD',
			amount: '1.00',
			quantity_precision: 2,
			execute_at: ts,
			created_at: ts,
		});
		const row = await db(TableName.ORDERS).where('id', holdId).first();
		expect(row?.side).toBe('HOLD');
	});

	it('T7-17 rejects an order missing any required column', async () => {
		const required = [
			'id',
			'user_id',
			'side',
			'amount',
			'quantity_precision',
			'execute_at',
			'created_at',
		];
		for (const col of required) {
			const broken: Record<string, unknown> = {
				id: createId(),
				user_id: '42',
				side: 'BUY',
				amount: '100.00',
				quantity_precision: 2,
				execute_at: ts,
				created_at: ts,
				[col]: null,
			};
			const err = await rejectionOf(insertOrderRow(broken));
			expect(err.code).toBe('SQLITE_CONSTRAINT_NOTNULL');
			expect(err.message).toContain(
				`NOT NULL constraint failed: ${TableName.ORDERS}.${col}`,
			);
		}
	});

	it('T7-18 blocks an order line whose stock id does not exist', async () => {
		const orderId = BigInt('179670150012300001');
		await insertOrder(orderId);
		const err = await rejectionOf(
			insertOrderLine({
				id: createId(),
				order_id: orderId,
				user_id: '42',
				stock_id: BigInt('999999999999999999'),
				weight: '1.0000',
				price: '1.0000',
				target_amount: '1.00000000',
				quantity: '1.00000000',
				amount: '1.000000000000',
			}),
		);
		expect(err.code).toBe('SQLITE_CONSTRAINT_FOREIGNKEY');
		expect(err.message).toContain('FOREIGN KEY constraint failed');
	});

	// Runs near the end: the rollback wipes the seeded rows.
	it('T5-23 rolls the migrations back and forward cleanly', async () => {
		await db.migrate.rollback();
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(false);
		expect(await db.schema.hasTable(TableName.ORDERS)).toBe(false);
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(false);
		await db.migrate.latest();
		await db.seed.run();
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(true);
		expect(await db.schema.hasTable(TableName.ORDERS)).toBe(true);
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(true);
		expect(await db(TableName.STOCKS)).toHaveLength(2);
	});

	it('T7-19 rolls all three tables back and restores them', async () => {
		await db.migrate.rollback();
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(false);
		expect(await db.schema.hasTable(TableName.ORDERS)).toBe(false);
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(false);
		await db.migrate.latest();
		await db.seed.run();
		expect(await db.schema.hasTable(TableName.STOCKS)).toBe(true);
		expect(await db.schema.hasTable(TableName.ORDERS)).toBe(true);
		expect(await db.schema.hasTable(TableName.ORDER_LINES)).toBe(true);
		expect(await db(TableName.STOCKS)).toHaveLength(2);
	});
});
