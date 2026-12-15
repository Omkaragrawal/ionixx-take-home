import request from 'supertest';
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

import { createApp } from 'app';
import { db } from 'database/index';
import { env } from 'env';
import { AppError } from 'errors/AppError';
import { orderLineRepository } from 'repositories/orderLineRepository';
import { orderRepository } from 'repositories/orderRepository';
import { TableName } from 'types/enums/tableName';
import type { OrderLineResponse, OrderResponse } from 'types/services/order';

const AAPL = 'US0378331005';
const TSLA = 'US88160R1014';
const INE = 'INE002A01018';

// Mon 2026-12-07 10:00 IST: NSE is open, so executeAt equals createdAt.
const OPEN_INSTANT = new Date('2026-12-07T04:30:00.000Z');

const app = createApp();

// Several tests change these per request; restore them after every test.
const ENV_DEFAULTS = {
	quantityDecimals: env.QUANTITY_DECIMALS,
	allowInactiveStocks: env.ALLOW_INACTIVE_STOCKS,
};

// supertest types res.body as any; these casts match how the app serialises each shape.
const orderBody = (body: unknown): OrderResponse => body as OrderResponse;
const listBody = (
	body: unknown,
): { orders: OrderResponse[]; limit: number; offset: number } =>
	body as { orders: OrderResponse[]; limit: number; offset: number };
const recordBody = (body: unknown): Record<string, unknown> =>
	body as Record<string, unknown>;
const fieldErrorsOf = (body: unknown): Record<string, string[]> | undefined =>
	(body as { errors?: { fieldErrors?: Record<string, string[]> } }).errors
		?.fieldErrors;
const formErrorsOf = (body: unknown): string[] | undefined =>
	(body as { errors?: { formErrors?: string[] } }).errors?.formErrors;

// Lines come back in id order, not portfolio order, so pick by isin.
const lineOf = (
	lines: OrderLineResponse[],
	isin: string,
): OrderLineResponse => {
	const line = lines.find((item) => item.isin === isin);
	if (line === undefined) {
		throw new Error(`no line for ${isin}`);
	}
	return line;
};

// A valid 60/40 challenge order, amount and weights as JSON numbers.
const challengeBody = {
	side: 'BUY',
	amount: 100,
	portfolio: [
		{ isin: AAPL, weight: 60 },
		{ isin: TSLA, weight: 40 },
	],
};

const createChallengeOrder = async (userId: string): Promise<OrderResponse> => {
	const res = await request(app)
		.post(`/users/${userId}/orders`)
		.send(challengeBody);
	expect(res.status).toBe(201);
	return orderBody(res.body);
};

// A JSON string padded with trailing whitespace to an exact UTF-8 byte length.
// Trailing whitespace stays valid JSON, so this grows the body without changing it.
const padJsonToBytes = (value: unknown, targetBytes: number): string => {
	const base = JSON.stringify(value);
	const need = targetBytes - Buffer.byteLength(base, 'utf8');
	if (need < 0) {
		throw new Error(`base body is ${Buffer.byteLength(base, 'utf8')} bytes`);
	}
	return base + ' '.repeat(need);
};

describe('QA HTTP API (in-memory sqlite)', () => {
	beforeAll(async () => {
		await db.migrate.latest();
		await db.seed.run();
	});

	afterAll(async () => {
		await db.destroy();
	});

	// Reset children before parents, re-seed, then pin the clock to an open market.
	beforeEach(async () => {
		await db(TableName.ORDER_LINES).del();
		await db(TableName.ORDERS).del();
		await db(TableName.STOCKS).del();
		await db.seed.run();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(OPEN_INSTANT);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		env.QUANTITY_DECIMALS = ENV_DEFAULTS.quantityDecimals;
		env.ALLOW_INACTIVE_STOCKS = ENV_DEFAULTS.allowInactiveStocks;
	});

	it('QA-01 takes amount boundaries from zero to one trillion through the endpoint', async () => {
		const send = (amount: unknown): request.Test =>
			request(app)
				.post('/users/42/orders')
				.send({
					side: 'BUY',
					amount,
					portfolio: [{ isin: AAPL, weight: 100, price: 0.05 }],
				});

		const zero = await send(0);
		expect(zero.status).toBe(400);
		expect(recordBody(zero.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(zero.body)?.amount).toBeDefined();

		const paisa = await send(0.01);
		expect(paisa.status).toBe(201);
		expect(orderBody(paisa.body).amount).toBe('0.01');
		expect(lineOf(orderBody(paisa.body).lines, AAPL).quantity).toBe('0.200');
		expect(orderBody(paisa.body).uninvestedRemainder).toBe('0');

		const trillion = await send(1000000000000);
		expect(trillion.status).toBe(201);
		expect(orderBody(trillion.body).amount).toBe('1000000000000');
		expect(lineOf(orderBody(trillion.body).lines, AAPL).quantity).toBe(
			'20000000000000.000',
		);
		expect(orderBody(trillion.body).uninvestedRemainder).toBe('0');

		const overLimit = await send('1000000000000.01');
		expect(overLimit.status).toBe(400);
		expect(recordBody(overLimit.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(overLimit.body)?.amount).toBeDefined();

		const threeDp = await send('10.123');
		expect(threeDp.status).toBe(400);
		expect(recordBody(threeDp.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(threeDp.body)?.amount).toBeDefined();
	});

	it('QA-02 rejects float noise as amount instead of rounding it', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: 0.30000000000000004,
				portfolio: [{ isin: AAPL, weight: 100, price: 0.05 }],
			});
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(recordBody(res.body).instance).toBe('/users/42/orders');
		expect(fieldErrorsOf(res.body)?.amount).toBeDefined();
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('QA-03 takes weight boundaries from zero to over one hundred', async () => {
		const send = (portfolio: unknown): request.Test =>
			request(app)
				.post('/users/42/orders')
				.send({ side: 'BUY', amount: '100000', portfolio });

		const a = await send([
			{ isin: AAPL, weight: 0 },
			{ isin: TSLA, weight: 100 },
		]);
		expect(a.status).toBe(400);
		expect(recordBody(a.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(a.body)?.portfolio).toBeDefined();

		const b = await send([
			{ isin: AAPL, weight: 0.0001 },
			{ isin: TSLA, weight: 99.9999 },
		]);
		expect(b.status).toBe(201);
		expect(lineOf(orderBody(b.body).lines, AAPL)).toMatchObject({
			weight: '0.0001',
			targetAmount: '0.1',
			quantity: '0.001',
			amount: '0.1',
		});
		expect(lineOf(orderBody(b.body).lines, TSLA)).toMatchObject({
			weight: '99.9999',
			targetAmount: '99999.9',
			quantity: '999.999',
			amount: '99999.9',
		});
		expect(orderBody(b.body).uninvestedRemainder).toBe('0');

		const c = await send([{ isin: AAPL, weight: 100 }]);
		expect(c.status).toBe(201);
		expect(lineOf(orderBody(c.body).lines, AAPL)).toMatchObject({
			weight: '100',
			quantity: '1000.000',
		});
		expect(orderBody(c.body).uninvestedRemainder).toBe('0');

		const d = await send([{ isin: AAPL, weight: 100.0001 }]);
		expect(d.status).toBe(400);
		expect(recordBody(d.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(d.body)?.portfolio).toBeDefined();

		const e = await send([
			{ isin: AAPL, weight: 50.00001 },
			{ isin: TSLA, weight: 49.99999 },
		]);
		expect(e.status).toBe(400);
		expect(recordBody(e.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(e.body)?.portfolio).toBeDefined();
	});

	it('QA-04 rejects weight sums just off one hundred and accepts an exact hundred', async () => {
		const send = (portfolio: unknown): request.Test =>
			request(app)
				.post('/users/42/orders')
				.send({ side: 'BUY', amount: '100', portfolio });

		const a = await send([
			{ isin: AAPL, weight: 50 },
			{ isin: TSLA, weight: 49.9999 },
		]);
		expect(a.status).toBe(400);
		expect(a.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(a.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(a.body)?.portfolio).toContain(
			'Weights must sum to 100',
		);

		const b = await send([
			{ isin: AAPL, weight: 33.3333, price: 7 },
			{ isin: TSLA, weight: 33.3333, price: 7 },
			{ isin: INE, weight: 33.3334, price: 7 },
		]);
		expect(b.status).toBe(201);
		expect(orderBody(b.body).lines).toHaveLength(3);
		for (const line of orderBody(b.body).lines) {
			expect(line.quantity).toBe('4.761');
			expect(line.amount).toBe('33.327');
		}
		expect(orderBody(b.body).uninvestedRemainder).toBe('0.019');

		const c = await send([
			{ isin: AAPL, weight: 50 },
			{ isin: TSLA, weight: 50.0001 },
		]);
		expect(c.status).toBe(400);
		expect(c.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(c.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(c.body)?.portfolio).toContain(
			'Weights must sum to 100',
		);
	});

	it('QA-06 enforces the five-paise price tick through the endpoint', async () => {
		const send = (price: unknown): request.Test =>
			request(app)
				.post('/users/42/orders')
				.send({
					side: 'BUY',
					amount: '10',
					portfolio: [{ isin: AAPL, weight: 100, price }],
				});

		for (const price of [0, 0.04, 0.07]) {
			const res = await send(price);
			expect(res.status).toBe(400);
			expect(res.headers['content-type']).toMatch(
				/^application\/problem\+json/,
			);
			expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
			expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
		}

		const nickel = await send(0.05);
		expect(nickel.status).toBe(201);
		expect(lineOf(orderBody(nickel.body).lines, AAPL)).toMatchObject({
			price: '0.05',
			quantity: '200.000',
			amount: '10',
		});
		expect(orderBody(nickel.body).uninvestedRemainder).toBe('0');

		const dime = await send(0.1);
		expect(dime.status).toBe(201);
		expect(lineOf(orderBody(dime.body).lines, AAPL)).toMatchObject({
			price: '0.1',
			quantity: '100.000',
			amount: '10',
		});
		expect(orderBody(dime.body).uninvestedRemainder).toBe('0');
	});

	it('QA-08 accepts a 50-char isin after trimming and rejects 51', async () => {
		const fifty = 'A'.repeat(50);
		const create = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: `  ${fifty.toLowerCase()}  `, weight: 100 }],
			});
		expect(create.status).toBe(201);
		const got = await request(app).get(
			`/users/42/orders/${orderBody(create.body).orderId}`,
		);
		expect(got.status).toBe(200);
		expect(lineOf(orderBody(got.body).lines, fifty)).toMatchObject({
			isin: fifty,
			symbol: fifty,
		});
		const [stock] = await db(TableName.STOCKS)
			.where('isin', fifty)
			.select<{ ticker: string; company_name: string }[]>(
				'ticker',
				'company_name',
			);
		expect(stock.ticker).toHaveLength(50);
		expect(stock.company_name).toHaveLength(50);

		const tooLong = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: `  ${'b'.repeat(51)}  `, weight: 100 }],
			});
		expect(tooLong.status).toBe(400);
		expect(tooLong.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(tooLong.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(tooLong.body)?.portfolio).toBeDefined();
	});

	it('QA-10 rejects the same stock twice in one order', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [
					{ isin: 'us0378331005', weight: 50 },
					{ isin: ' US0378331005 ', weight: 50 },
				],
			});
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(recordBody(res.body).instance).toBe('/users/42/orders');
		expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
	});

	it('QA-11 takes user-id boundaries across all three endpoints', async () => {
		// userId '0' works end to end, and '00' is a different, unknown owner.
		const zero = await createChallengeOrder('0');
		expect(zero.userId).toBe('0');
		expect((await request(app).get('/users/0/orders')).status).toBe(200);
		const zeroGet = await request(app).get(`/users/0/orders/${zero.orderId}`);
		expect(zeroGet.status).toBe(200);
		expect(orderBody(zeroGet.body).userId).toBe('0');
		const asOO = await request(app).get(`/users/00/orders/${zero.orderId}`);
		expect(asOO.status).toBe(404);
		expect(recordBody(asOO.body).code).toBe('OS-OR03-1003-0000-005');

		// A full ten-digit user id works too.
		const ten = await createChallengeOrder('1234567890');
		expect(ten.userId).toBe('1234567890');
		expect((await request(app).get('/users/1234567890/orders')).status).toBe(
			200,
		);
		const tenGet = await request(app).get(
			`/users/1234567890/orders/${ten.orderId}`,
		);
		expect(tenGet.status).toBe(200);
		expect(orderBody(tenGet.body).userId).toBe('1234567890');

		// Eleven digits is one too many on every endpoint.
		const post = await request(app)
			.post('/users/12345678901/orders')
			.send(challengeBody);
		expect(post.status).toBe(400);
		expect(recordBody(post.body).code).toBe('OS-OR01-0000-0000-002');
		expect(fieldErrorsOf(post.body)?.userId).toBeDefined();
		const list = await request(app).get('/users/12345678901/orders');
		expect(list.status).toBe(400);
		expect(recordBody(list.body).code).toBe('OS-OR02-0000-0000-002');
		expect(fieldErrorsOf(list.body)?.userId).toBeDefined();
		const one = await request(app).get(
			'/users/12345678901/orders/179661780000000001',
		);
		expect(one.status).toBe(400);
		expect(recordBody(one.body).code).toBe('OS-OR03-0000-0000-002');
		expect(fieldErrorsOf(one.body)?.userId).toBeDefined();
	});

	it('QA-13 reads back an all-zero id as not-found and distinguishes the last digit', async () => {
		const id = BigInt('179661780000050000');
		const [aapl] = await db(TableName.STOCKS)
			.where('isin', AAPL)
			.select<{ id: bigint }[]>('id');
		await db(TableName.ORDERS).insert({
			id,
			user_id: '42',
			side: 'BUY',
			amount: '100',
			quantity_precision: 3,
			execute_at: OPEN_INSTANT,
			created_at: OPEN_INSTANT,
		});
		await db(TableName.ORDER_LINES).insert({
			id: BigInt('179661780000050500'),
			order_id: id,
			user_id: '42',
			stock_id: aapl.id,
			weight: '100',
			price: '100',
			target_amount: '100',
			quantity: '1',
			amount: '100',
		});

		const zeros = await request(app).get('/users/42/orders/000000000000000000');
		expect(zeros.status).toBe(404);
		expect(zeros.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(zeros.body).code).toBe('OS-OR03-1003-0000-005');

		const exact = await request(app).get('/users/42/orders/179661780000050000');
		expect(exact.status).toBe(200);
		expect(orderBody(exact.body).orderId).toBe('179661780000050000');

		const nextId = await request(app).get(
			'/users/42/orders/179661780000050001',
		);
		expect(nextId.status).toBe(404);
		expect(recordBody(nextId.body).code).toBe('OS-OR03-1003-0000-005');
	});

	it('QA-14 takes page-size boundaries of zero, one and one hundred', async () => {
		for (let i = 0; i < 101; i += 1) {
			vi.setSystemTime(new Date(OPEN_INSTANT.getTime() + i * 1000));
			await createChallengeOrder('42');
		}
		const zero = await request(app).get('/users/42/orders?limit=0');
		expect(zero.status).toBe(400);
		expect(recordBody(zero.body).code).toBe('OS-OR02-0000-0000-002');
		expect(fieldErrorsOf(zero.body)?.limit).toBeDefined();

		const one = await request(app).get('/users/42/orders?limit=1');
		expect(one.status).toBe(200);
		expect(listBody(one.body).orders).toHaveLength(1);
		expect(listBody(one.body).limit).toBe(1);
		expect(listBody(one.body).offset).toBe(0);

		const hundred = await request(app).get('/users/42/orders?limit=100');
		expect(hundred.status).toBe(200);
		expect(listBody(hundred.body).orders).toHaveLength(100);
		expect(listBody(hundred.body).limit).toBe(100);
		for (let i = 0; i + 1 < listBody(hundred.body).orders.length; i += 1) {
			expect(
				BigInt(listBody(hundred.body).orders[i].orderId) >
					BigInt(listBody(hundred.body).orders[i + 1].orderId),
			).toBe(true);
		}
	});

	it('QA-15 takes offset boundaries of minus one, zero and past the end', async () => {
		vi.setSystemTime(new Date('2026-12-07T04:30:00.000Z'));
		await createChallengeOrder('42');
		vi.setSystemTime(new Date('2026-12-07T05:00:00.000Z'));
		await createChallengeOrder('42');

		const negative = await request(app).get('/users/42/orders?offset=-1');
		expect(negative.status).toBe(400);
		expect(recordBody(negative.body).code).toBe('OS-OR02-0000-0000-002');
		expect(fieldErrorsOf(negative.body)?.offset).toBeDefined();

		const zero = await request(app).get('/users/42/orders?offset=0');
		expect(zero.status).toBe(200);
		expect(listBody(zero.body).orders).toHaveLength(2);
		expect(listBody(zero.body).orders[0].createdAt).toBe(
			'2026-12-07T05:00:00.000Z',
		);
		expect(listBody(zero.body).orders[1].createdAt).toBe(
			'2026-12-07T04:30:00.000Z',
		);

		const past = await request(app).get('/users/42/orders?offset=2');
		expect(past.status).toBe(200);
		expect(recordBody(past.body)).toEqual({ orders: [], limit: 20, offset: 2 });

		const far = await request(app).get('/users/42/orders?offset=50');
		expect(far.status).toBe(200);
		expect(recordBody(far.body)).toEqual({ orders: [], limit: 20, offset: 50 });
	});

	it('QA-16 defaults blank page settings and rejects decimal ones', async () => {
		const blank = await request(app).get(
			'/users/42/orders?limit=%20%20&offset=%20',
		);
		expect(blank.status).toBe(200);
		expect(recordBody(blank.body)).toEqual({
			orders: [],
			limit: 20,
			offset: 0,
		});

		const limit = await request(app).get('/users/42/orders?limit=1.5');
		expect(limit.status).toBe(400);
		expect(recordBody(limit.body).code).toBe('OS-OR02-0000-0000-002');
		expect(fieldErrorsOf(limit.body)?.limit).toBeDefined();

		const offset = await request(app).get(
			'/users/42/orders?offset=1.00000000000000001',
		);
		expect(offset.status).toBe(400);
		expect(recordBody(offset.body).code).toBe('OS-OR02-0000-0000-002');
		expect(fieldErrorsOf(offset.body)?.offset).toBeDefined();
	});

	it('QA-17 keeps eight-decimal quantities and tiny remainders as plain text', async () => {
		env.QUANTITY_DECIMALS = 8;
		const create = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100, price: '3' }],
			});
		expect(create.status).toBe(201);
		const got = await request(app).get(
			`/users/42/orders/${orderBody(create.body).orderId}`,
		);
		expect(got.status).toBe(200);
		const order = orderBody(got.body);
		expect(order.quantityPrecision).toBe(8);
		expect(order.amount).toBe('100');
		expect(order.uninvestedRemainder).toBe('0.00000001');
		expect(lineOf(order.lines, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '100',
			price: '3',
			targetAmount: '100',
			amount: '99.99999999',
			quantity: '33.33333333',
		});
	});

	it('QA-18 keeps a stored zero-share line and precision after the setting changes', async () => {
		env.QUANTITY_DECIMALS = 0;
		const create = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '200',
				portfolio: [
					{ isin: AAPL, weight: 99 },
					{ isin: TSLA, weight: 1 },
				],
			});
		expect(create.status).toBe(201);

		env.QUANTITY_DECIMALS = 3;
		const got = await request(app).get(
			`/users/42/orders/${orderBody(create.body).orderId}`,
		);
		expect(got.status).toBe(200);
		for (const order of [orderBody(create.body), orderBody(got.body)]) {
			expect(order.quantityPrecision).toBe(0);
			expect(order.uninvestedRemainder).toBe('100');
			expect(lineOf(order.lines, AAPL)).toMatchObject({
				quantity: '1',
				amount: '100',
				targetAmount: '198',
			});
			expect(lineOf(order.lines, TSLA)).toMatchObject({
				quantity: '0',
				amount: '0',
				targetAmount: '2',
			});
		}
	});

	it('QA-19 schedules the pre-open blink and opens on the exact opening second', async () => {
		vi.setSystemTime(new Date('2026-12-07T03:44:59.999Z'));
		const before = await request(app)
			.post('/users/42/orders')
			.send(challengeBody);
		expect(before.status).toBe(201);
		expect(orderBody(before.body).marketOpen).toBe(false);
		expect(orderBody(before.body).createdAt).toBe('2026-12-07T03:44:59.999Z');
		expect(orderBody(before.body).executeAt).toBe('2026-12-07T03:45:00.000Z');

		vi.setSystemTime(new Date('2026-12-07T03:45:00.000Z'));
		const atOpen = await request(app)
			.post('/users/42/orders')
			.send(challengeBody);
		expect(atOpen.status).toBe(201);
		expect(orderBody(atOpen.body).marketOpen).toBe(true);
		expect(orderBody(atOpen.body).createdAt).toBe('2026-12-07T03:45:00.000Z');
		expect(orderBody(atOpen.body).executeAt).toBe('2026-12-07T03:45:00.000Z');
	});

	it('QA-20 stays open at the pre-close blink and closes on the exact closing second', async () => {
		vi.setSystemTime(new Date('2026-12-07T09:59:59.999Z'));
		const before = await request(app)
			.post('/users/42/orders')
			.send(challengeBody);
		expect(before.status).toBe(201);
		expect(orderBody(before.body).marketOpen).toBe(true);
		expect(orderBody(before.body).createdAt).toBe('2026-12-07T09:59:59.999Z');
		expect(orderBody(before.body).executeAt).toBe('2026-12-07T09:59:59.999Z');

		vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'));
		const atClose = await request(app)
			.post('/users/42/orders')
			.send(challengeBody);
		expect(atClose.status).toBe(201);
		expect(orderBody(atClose.body).marketOpen).toBe(false);
		expect(orderBody(atClose.body).createdAt).toBe('2026-12-07T10:00:00.000Z');
		expect(orderBody(atClose.body).executeAt).toBe('2026-12-08T03:45:00.000Z');
	});

	it('QA-21 waits for Monday from Friday close, Saturday and Sunday night', async () => {
		const instants = [
			'2026-12-11T10:00:00.000Z',
			'2026-12-12T06:30:00.000Z',
			'2026-12-13T18:29:00.000Z',
		];
		const ids: string[] = [];
		for (const instant of instants) {
			vi.setSystemTime(new Date(instant));
			const res = await request(app)
				.post('/users/42/orders')
				.send(challengeBody);
			expect(res.status).toBe(201);
			expect(orderBody(res.body).marketOpen).toBe(false);
			expect(orderBody(res.body).executeAt).toBe('2026-12-14T03:45:00.000Z');
			ids.push(orderBody(res.body).orderId);
		}
		vi.setSystemTime(new Date('2026-12-14T04:00:00.000Z'));
		for (const id of ids) {
			const res = await request(app).get(`/users/42/orders/${id}`);
			expect(res.status).toBe(200);
			expect(orderBody(res.body).marketOpen).toBe(false);
			expect(orderBody(res.body).executeAt).toBe('2026-12-14T03:45:00.000Z');
		}
	});

	it('QA-23 accepts a large order just under the 100 KB limit', async () => {
		const portfolio = Array.from({ length: 2000 }, (_, i) => ({
			isin: `QAZZ${String(i).padStart(6, '0')}`,
			weight: 0.05,
		}));
		const body = padJsonToBytes(
			{ side: 'BUY', amount: '1000000', portfolio },
			102380,
		);
		expect(Buffer.byteLength(body, 'utf8')).toBe(102380);
		const res = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send(body);
		expect(res.status).toBe(201);
		expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
		expect(orderBody(res.body).lines).toHaveLength(2000);
		for (const line of orderBody(res.body).lines) {
			expect(line.quantity).toBe('5.000');
			expect(line.amount).toBe('500');
		}
		expect(orderBody(res.body).uninvestedRemainder).toBe('0');
		const got = await request(app).get(
			`/users/42/orders/${orderBody(res.body).orderId}`,
		);
		expect(got.status).toBe(200);
		expect(orderBody(got.body).lines).toHaveLength(2000);
	});

	it('QA-24 turns away a body one byte over the 100 KB limit', async () => {
		const portfolio = Array.from({ length: 2000 }, (_, i) => ({
			isin: `QAZZ${String(i).padStart(6, '0')}`,
			weight: 0.05,
		}));
		const body = padJsonToBytes(
			{ side: 'BUY', amount: '1000000', portfolio },
			102401,
		);
		expect(Buffer.byteLength(body, 'utf8')).toBe(102401);
		const res = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send(body);
		expect(res.status).toBe(413);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
		expect(recordBody(res.body)).toMatchObject({
			title: 'Content Too Large',
			status: 413,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-004',
		});
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('QA-25 adds a brand-new stock with the buyer id and the default price', async () => {
		const create = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '200',
				portfolio: [{ isin: ' ine002a01018 ', weight: 100 }],
			});
		expect(create.status).toBe(201);
		const got = await request(app).get(
			`/users/42/orders/${orderBody(create.body).orderId}`,
		);
		expect(got.status).toBe(200);
		expect(lineOf(orderBody(got.body).lines, INE)).toMatchObject({
			symbol: INE,
			isin: INE,
			price: '100',
			quantity: '2.000',
			amount: '200',
		});
		expect(orderBody(got.body).uninvestedRemainder).toBe('0');
		const [stock] = await db(TableName.STOCKS)
			.where('isin', INE)
			.select<
				{
					ticker: string;
					company_name: string;
					price: number;
					created_by_user_id: string;
				}[]
			>('ticker', 'company_name', 'price', 'created_by_user_id');
		expect(stock.ticker).toBe(INE);
		expect(stock.company_name).toBe(INE);
		expect(stock.price).toBe(100);
		expect(stock.created_by_user_id).toBe('42');
	});

	it('QA-26 never lets a partner price overwrite the stored price', async () => {
		const first = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '500',
				portfolio: [{ isin: AAPL, weight: 100, price: '250' }],
			});
		expect(first.status).toBe(201);
		expect(lineOf(orderBody(first.body).lines, AAPL)).toMatchObject({
			price: '250',
			quantity: '2.000',
			amount: '500',
		});
		const second = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '500',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(second.status).toBe(201);
		expect(lineOf(orderBody(second.body).lines, AAPL)).toMatchObject({
			price: '100',
			quantity: '5.000',
			amount: '500',
		});
	});

	it('QA-27 uses a non-default stored price when the request omits it', async () => {
		await db(TableName.STOCKS).where('isin', AAPL).update({ price: 125.5 });
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '251',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(res.status).toBe(201);
		expect(lineOf(orderBody(res.body).lines, AAPL)).toMatchObject({
			price: '125.5',
			targetAmount: '251',
			quantity: '2.000',
			amount: '251',
		});
		expect(orderBody(res.body).uninvestedRemainder).toBe('0');
	});

	it('QA-28 sells with no holdings check', async () => {
		const res = await request(app)
			.post('/users/77/orders')
			.send({
				side: 'SELL',
				amount: '100',
				portfolio: [
					{ isin: AAPL, weight: 60 },
					{ isin: TSLA, weight: 40 },
				],
			});
		expect(res.status).toBe(201);
		expect(orderBody(res.body).side).toBe('SELL');
		expect(orderBody(res.body).amount).toBe('100');
		expect(orderBody(res.body).uninvestedRemainder).toBe('0');
		expect(lineOf(orderBody(res.body).lines, AAPL).quantity).toBe('0.600');
		expect(lineOf(orderBody(res.body).lines, TSLA).quantity).toBe('0.400');
		const list = await request(app).get('/users/77/orders');
		expect(list.status).toBe(200);
		expect(listBody(list.body).orders[0].side).toBe('SELL');
	});

	it('QA-29 lists every paused stock in order and saves no new stock', async () => {
		await db(TableName.STOCKS)
			.whereIn('isin', [AAPL, TSLA])
			.update({ is_active: false });
		env.ALLOW_INACTIVE_STOCKS = false;

		const newStock = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: INE, weight: 100 }],
			});
		expect(newStock.status).toBe(201);
		expect(lineOf(orderBody(newStock.body).lines, INE).symbol).toBe(INE);

		const paused = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [
					{ isin: TSLA, weight: 40 },
					{ isin: 'INE009A01021', weight: 20 },
					{ isin: AAPL, weight: 40 },
				],
			});
		expect(paused.status).toBe(422);
		expect(paused.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(paused.body).code).toBe('OS-OR01-1001-0000-006');
		expect(recordBody(paused.body).detail).toBe(
			'Inactive stocks: US88160R1014, US0378331005',
		);
		const rows = await db(TableName.STOCKS)
			.where('isin', 'INE009A01021')
			.select('isin');
		expect(rows).toHaveLength(0);
	});

	it('QA-30 lets the paused-stock error win over a too-small amount', async () => {
		await db(TableName.STOCKS).where('isin', AAPL).update({ is_active: false });
		env.ALLOW_INACTIVE_STOCKS = false;
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '0.01',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(res.status).toBe(422);
		expect(recordBody(res.body).code).toBe('OS-OR01-1001-0000-006');
		expect(recordBody(res.body).detail).toBe('Inactive stocks: US0378331005');
	});

	it('QA-31 saves no new stock when a tiny order is rejected with 422', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '0.01',
				portfolio: [{ isin: INE, weight: 100 }],
			});
		expect(res.status).toBe(422);
		expect(recordBody(res.body).code).toBe('OS-OR01-1001-0000-007');
		expect(recordBody(res.body).detail).toBe('Every line rounds to 0 shares');
		expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
			c: 2,
		});
		expect(
			await db(TableName.STOCKS).where('isin', INE).select('isin'),
		).toHaveLength(0);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('QA-32 lists each order with its own remainder, flag and lines', async () => {
		vi.setSystemTime(new Date('2026-12-07T04:30:00.000Z'));
		await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '1000',
				portfolio: [
					{ isin: AAPL, weight: 70, price: '33.35' },
					{ isin: TSLA, weight: 30, price: '12.5' },
				],
			})
			.expect(201);
		vi.setSystemTime(new Date('2026-12-12T06:30:00.000Z'));
		await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100 }],
			})
			.expect(201);

		const res = await request(app).get('/users/42/orders');
		expect(res.status).toBe(200);
		const list = listBody(res.body);
		expect(list.orders).toHaveLength(2);
		expect(list.orders[0].marketOpen).toBe(false);
		expect(list.orders[0].executeAt).toBe('2026-12-14T03:45:00.000Z');
		expect(list.orders[0].uninvestedRemainder).toBe('0');
		expect(list.orders[0].lines).toHaveLength(1);
		expect(list.orders[1].marketOpen).toBe(true);
		expect(list.orders[1].uninvestedRemainder).toBe('0.01685');
		expect(list.orders[1].lines).toHaveLength(2);
		expect(lineOf(list.orders[1].lines, AAPL)).toMatchObject({
			amount: '699.98315',
			quantity: '20.989',
		});
		expect(lineOf(list.orders[1].lines, TSLA)).toMatchObject({
			amount: '300',
			quantity: '24.000',
		});
	});

	it('QA-33 pages same-millisecond orders by biggest id first', async () => {
		await createChallengeOrder('42');
		await createChallengeOrder('42');
		await createChallengeOrder('42');

		const page1 = await request(app).get('/users/42/orders?limit=2&offset=0');
		expect(page1.status).toBe(200);
		expect(listBody(page1.body).orders).toHaveLength(2);
		expect(
			BigInt(listBody(page1.body).orders[0].orderId) >
				BigInt(listBody(page1.body).orders[1].orderId),
		).toBe(true);

		const page2 = await request(app).get('/users/42/orders?limit=2&offset=2');
		expect(page2.status).toBe(200);
		expect(listBody(page2.body).orders).toHaveLength(1);
		expect(
			BigInt(listBody(page1.body).orders[1].orderId) >
				BigInt(listBody(page2.body).orders[0].orderId),
		).toBe(true);

		const ids = new Set([
			listBody(page1.body).orders[0].orderId,
			listBody(page1.body).orders[1].orderId,
			listBody(page2.body).orders[0].orderId,
		]);
		expect(ids.size).toBe(3);
	});

	it('QA-34 adds one shared new stock when two users race', async () => {
		const [a, b] = await Promise.all([
			request(app)
				.post('/users/42/orders')
				.send({
					side: 'BUY',
					amount: '100',
					portfolio: [{ isin: INE, weight: 100 }],
				}),
			request(app)
				.post('/users/99/orders')
				.send({
					side: 'BUY',
					amount: '100',
					portfolio: [{ isin: INE, weight: 100 }],
				}),
		]);
		expect(a.status).toBe(201);
		expect(b.status).toBe(201);
		expect(orderBody(a.body).orderId).toMatch(/^\d{18}$/);
		expect(orderBody(b.body).orderId).toMatch(/^\d{18}$/);
		expect(orderBody(a.body).orderId).not.toBe(orderBody(b.body).orderId);
		expect(lineOf(orderBody(a.body).lines, INE)).toMatchObject({
			symbol: INE,
			price: '100',
			quantity: '1.000',
		});
		const stocks = await db(TableName.STOCKS)
			.where('isin', INE)
			.select<{ created_by_user_id: string }[]>('created_by_user_id');
		expect(stocks).toHaveLength(1);
		expect(['42', '99']).toContain(stocks[0].created_by_user_id);
	});

	it('QA-35 gives ten same-millisecond orders distinct ids and keeps their lines', async () => {
		const requests = Array.from({ length: 10 }, (_, i) =>
			request(app)
				.post('/users/42/orders')
				.send({
					side: 'BUY',
					amount: '100',
					portfolio:
						i % 2 === 0 ?
							[{ isin: AAPL, weight: 100 }]
						:	[
								{ isin: AAPL, weight: 60 },
								{ isin: TSLA, weight: 40 },
							],
				}),
		);
		const responses = await Promise.all(requests);
		const ids = new Set<string>();
		for (const res of responses) {
			expect(res.status).toBe(201);
			expect(orderBody(res.body).orderId).toMatch(/^\d{18}$/);
			ids.add(orderBody(res.body).orderId);
		}
		expect(ids.size).toBe(10);

		const list = await request(app).get('/users/42/orders?limit=20&offset=0');
		expect(list.status).toBe(200);
		expect(listBody(list.body).orders).toHaveLength(10);
		for (let i = 0; i + 1 < listBody(list.body).orders.length; i += 1) {
			expect(
				BigInt(listBody(list.body).orders[i].orderId) >
					BigInt(listBody(list.body).orders[i + 1].orderId),
			).toBe(true);
		}
		for (const order of listBody(list.body).orders) {
			expect([1, 2]).toContain(order.lines.length);
		}
	});

	it('QA-37 keeps a leading-zero user id apart from the trimmed one', async () => {
		await createChallengeOrder('0042');
		await createChallengeOrder('42');
		const forty2 = await request(app).get('/users/42/orders');
		expect(forty2.status).toBe(200);
		expect(listBody(forty2.body).orders).toHaveLength(1);
		expect(listBody(forty2.body).orders[0].userId).toBe('42');
		const zero042 = await request(app).get('/users/0042/orders');
		expect(zero042.status).toBe(200);
		expect(listBody(zero042.body).orders).toHaveLength(1);
		expect(listBody(zero042.body).orders[0].userId).toBe('0042');
	});

	it('QA-38 blocks sql words and path dots in the address with a clean 400', async () => {
		const a = await request(app)
			.post('/users/42%20OR%201=1/orders')
			.send(challengeBody);
		expect(a.status).toBe(400);
		expect(recordBody(a.body).code).toBe('OS-OR01-0000-0000-002');

		const b = await request(app).get('/users/42/orders/179661780000012345%27');
		expect(b.status).toBe(400);
		expect(recordBody(b.body).code).toBe('OS-OR03-0000-0000-002');

		const c = await request(app).get('/users/..%2F42/orders');
		expect(c.status).toBe(400);
		expect(recordBody(c.body).code).toBe('OS-OR02-0000-0000-002');

		for (const res of [a, b, c]) {
			const text = JSON.stringify(res.body);
			expect(text).not.toMatch(/SQLITE|syntax error|at Object|\.ts:\d+/i);
		}
	});

	it('QA-39 stores sql-injection isin text as plain data', async () => {
		const isin = "X'; DROP TABLE orders;--";
		const create = await request(app)
			.post('/users/42/orders')
			.send({ side: 'BUY', amount: '100', portfolio: [{ isin, weight: 100 }] });
		expect(create.status).toBe(201);
		const got = await request(app).get(
			`/users/42/orders/${orderBody(create.body).orderId}`,
		);
		expect(got.status).toBe(200);
		const line = orderBody(got.body).lines[0];
		expect(line.isin).toBe("X'; DROP TABLE ORDERS;--");
		expect(line.symbol).toBe("X'; DROP TABLE ORDERS;--");
		expect(await db.schema.hasTable('orders')).toBe(true);
		expect(await db.schema.hasTable('stocks')).toBe(true);
	});

	it('QA-40 ignores extra client-supplied ids and symbols', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				userId: '99',
				orderId: '111111111111111111',
				marketOpen: false,
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100, stockId: 999, symbol: 'FAKE' }],
			});
		expect(res.status).toBe(201);
		expect(orderBody(res.body).userId).toBe('42');
		expect(orderBody(res.body).orderId).toMatch(/^1796617800000\d{5}$/);
		expect(orderBody(res.body).marketOpen).toBe(true);
		expect(lineOf(orderBody(res.body).lines, AAPL).symbol).toBe('AAPL');
	});

	it('QA-41 keeps helmet headers and hides the server on error answers', async () => {
		for (const path of ['/nope', '/users/42/orders/999999999999999999']) {
			const res = await request(app).get(path);
			expect(res.status).toBe(404);
			expect(res.headers['content-type']).toMatch(
				/^application\/problem\+json/,
			);
			expect(res.headers['x-content-type-options']).toBe('nosniff');
			expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
			expect(res.headers['x-powered-by']).toBeUndefined();
		}
	});

	it('QA-42 returns a safe 500 and rolls back when saving lines crashes', async () => {
		vi.spyOn(orderLineRepository, 'insertMany').mockRejectedValue(
			AppError.from(new Error('disk full')).addContext({
				repository: 'orderLine.insertMany',
			}),
		);
		const errorSpy = vi
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: INE, weight: 100 }],
			});
		expect(res.status).toBe(500);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Internal Server Error',
			status: 500,
			instance: '/users/42/orders',
			code: 'OS-OR01-1001-5101-000',
		});
		expect(JSON.stringify(res.body)).not.toContain('disk full');
		expect(errorSpy).toHaveBeenCalledWith(
			'OS-OR01-1001-5101-000',
			expect.objectContaining({ message: 'disk full' }),
		);
		expect(
			await db(TableName.STOCKS).where('isin', INE).select('isin'),
		).toHaveLength(0);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('QA-43 returns a safe 500 with the list code when reading orders crashes', async () => {
		vi.spyOn(orderRepository, 'findByUser').mockRejectedValue(
			AppError.from(new Error('connection lost')).addContext({
				repository: 'order.findByUser',
			}),
		);
		const errorSpy = vi
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		const res = await request(app).get('/users/42/orders?limit=10&offset=0');
		expect(res.status).toBe(500);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Internal Server Error',
			status: 500,
			instance: '/users/42/orders?limit=10&offset=0',
			code: 'OS-OR02-1002-5202-000',
		});
		expect(JSON.stringify(res.body)).not.toContain('connection lost');
		expect(errorSpy).toHaveBeenCalledWith(
			'OS-OR02-1002-5202-000',
			expect.objectContaining({ message: 'connection lost' }),
		);
	});

	it('QA-44 stays quiet in the console for 400, 404 and 422 answers', async () => {
		const errorSpy = vi
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		const bad = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 99 }],
			});
		expect(bad.status).toBe(400);
		const missing = await request(app).get('/nope');
		expect(missing.status).toBe(404);
		const small = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '0.01',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(small.status).toBe(422);
		for (const res of [bad, missing, small]) {
			expect(res.headers['content-type']).toMatch(
				/^application\/problem\+json/,
			);
		}
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it('QA-45 reads an empty array or object body as a form error, not broken json', async () => {
		const array = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send('[]');
		expect(array.status).toBe(400);
		expect(array.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(array.body).code).toBe('OS-0000-0000-0000-002');
		expect(formErrorsOf(array.body)?.length).toBeGreaterThan(0);

		const object = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send('{}');
		expect(object.status).toBe(400);
		expect(recordBody(object.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(object.body)?.side).toBeDefined();
		expect(fieldErrorsOf(object.body)?.amount).toBeDefined();
		expect(fieldErrorsOf(object.body)?.portfolio).toBeDefined();
	});

	it('QA-46 returns the standard 404 card for an extra segment or wrong method', async () => {
		const extra = await request(app).get(
			'/users/42/orders/179661780000012345/lines',
		);
		expect(extra.status).toBe(404);
		expect(extra.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(extra.body)).toMatchObject({
			title: 'Not Found',
			code: 'OS-0000-0000-0000-001',
			instance: '/users/42/orders/179661780000012345/lines',
		});

		const patch = await request(app).patch('/users/42/orders');
		expect(patch.status).toBe(404);
		expect(patch.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(patch.body)).toMatchObject({
			title: 'Not Found',
			code: 'OS-0000-0000-0000-001',
			instance: '/users/42/orders',
		});
	});

	it('QA-55 keeps padded money clean in the receipt and quantity at three places', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100.00',
				portfolio: [{ isin: AAPL, weight: '100.0000', price: '25.50' }],
			});
		expect(res.status).toBe(201);
		expect(orderBody(res.body).amount).toBe('100');
		expect(orderBody(res.body).uninvestedRemainder).toBe('0.0145');
		expect(lineOf(orderBody(res.body).lines, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '100',
			price: '25.5',
			targetAmount: '100',
			quantity: '3.921',
			amount: '99.9855',
		});
	});

	it('QA-56 refuses a price above the cap instead of crashing storage', async () => {
		const atCap = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: 100,
				portfolio: [
					{ isin: AAPL, weight: 50, price: '1000000000000' },
					{ isin: TSLA, weight: 50 },
				],
			});
		expect(atCap.status).toBe(201);
		expect(lineOf(orderBody(atCap.body).lines, AAPL)).toMatchObject({
			quantity: '0.000',
			amount: '0',
		});

		const overCap = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: 100,
				portfolio: [
					{ isin: AAPL, weight: 50, price: '1000000000000.05' },
					{ isin: TSLA, weight: 50 },
				],
			});
		expect(overCap.status).toBe(400);
		expect(overCap.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(overCap.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(overCap.body)?.portfolio).toBeDefined();
	});
});
