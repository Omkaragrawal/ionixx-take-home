import { DateTime } from 'luxon';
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
import { orderRepository } from 'repositories/orderRepository';
import { TableName } from 'types/enums/tableName';
import type { OrderLineResponse, OrderResponse } from 'types/services/order';

const AAPL = 'US0378331005';
const TSLA = 'US88160R1014';

// Mon 2026-12-07 10:00 ET is in session, so executeAt equals createdAt.
const OPEN_INSTANT = new Date('2026-12-07T15:00:00.000Z');

// The challenge 60/40 order, amount and weights sent as JSON numbers.
const challengeBody = {
	side: 'BUY',
	amount: 100,
	portfolio: [
		{ isin: AAPL, weight: 60 },
		{ isin: TSLA, weight: 40 },
	],
};

const app = createApp();

// T9-14 and T9-15 change these per request; restore them after every test.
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

const createChallengeOrder = async (userId: string): Promise<OrderResponse> => {
	const res = await request(app)
		.post(`/users/${userId}/orders`)
		.send(challengeBody);
	expect(res.status).toBe(201);
	return orderBody(res.body);
};

describe('orders HTTP API (in-memory sqlite)', () => {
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

	it('T9-01 creates an order and returns the receipt, timing header and 18-digit id', async () => {
		const res = await request(app).post('/users/42/orders').send(challengeBody);
		expect(res.status).toBe(201);
		expect(res.headers['content-type']).toMatch(/application\/json/);
		expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
		const order = orderBody(res.body);
		expect(order.orderId).toMatch(/^1796655600000\d{5}$/);
		expect(order).toMatchObject({
			userId: '42',
			side: 'BUY',
			amount: '100',
			uninvestedRemainder: '0',
			quantityPrecision: 3,
			executeAt: '2026-12-07T15:00:00.000Z',
			marketOpen: true,
			createdAt: '2026-12-07T15:00:00.000Z',
		});
		expect(order.lines).toHaveLength(2);
		expect(lineOf(order.lines, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '60',
			price: '100',
			targetAmount: '60',
			amount: '60',
			quantity: '0.600',
		});
		expect(lineOf(order.lines, TSLA)).toEqual({
			isin: TSLA,
			symbol: 'TSLA',
			weight: '40',
			price: '100',
			targetAmount: '40',
			amount: '40',
			quantity: '0.400',
		});
	});

	it('T9-02 lists the placed order with the default page settings', async () => {
		const created = await createChallengeOrder('42');
		const res = await request(app).get('/users/42/orders');
		expect(res.status).toBe(200);
		expect(res.headers['content-type']).toMatch(/application\/json/);
		const list = listBody(res.body);
		expect(list.limit).toBe(20);
		expect(list.offset).toBe(0);
		expect(list.orders).toHaveLength(1);
		expect(list.orders[0].orderId).toBe(created.orderId);
	});

	it('T9-03 returns one order for its owner', async () => {
		const created = await createChallengeOrder('42');
		const res = await request(app).get(`/users/42/orders/${created.orderId}`);
		expect(res.status).toBe(200);
		expect(res.headers['content-type']).toMatch(/application\/json/);
		const order = orderBody(res.body);
		expect(order.orderId).toBe(created.orderId);
		expect(order.userId).toBe('42');
		expect(order.lines).toHaveLength(2);
		expect(order).toEqual(created);
	});

	it('T9-04 hides another user order behind 404 problem+json', async () => {
		const created = await createChallengeOrder('42');
		const res = await request(app).get(`/users/43/orders/${created.orderId}`);
		expect(res.status).toBe(404);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			detail: 'Order not found',
			instance: `/users/43/orders/${created.orderId}`,
			code: 'OS-OR03-1003-0000-005',
		});
	});

	it('T9-05 rejects a bad order id shape with the get-order controller code', async () => {
		const badIds = [
			'17966178000001234', // 17 digits
			'1796617800000123456', // 19 digits
			'17966178000001234a', // has a letter
		];
		for (const badId of badIds) {
			const res = await request(app).get(`/users/42/orders/${badId}`);
			expect(res.status).toBe(400);
			expect(res.headers['content-type']).toMatch(
				/^application\/problem\+json/,
			);
			expect(recordBody(res.body)).toMatchObject({
				type: 'about:blank',
				title: 'Bad Request',
				status: 400,
				instance: `/users/42/orders/${badId}`,
				code: 'OS-OR03-0000-0000-002',
			});
			expect(fieldErrorsOf(res.body)?.orderId).toBeDefined();
			expect(recordBody(res.body).detail).toBeUndefined();
		}
	});

	it('T9-06 rejects a non-digit user id on create with the create controller code', async () => {
		const res = await request(app)
			.post('/users/abc/orders')
			.send(challengeBody);
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/abc/orders',
			code: 'OS-OR01-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)?.userId).toBeDefined();
		expect(recordBody(res.body).detail).toBeUndefined();
	});

	it('T9-07 rejects weights that do not sum to 100 before the controller', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: 100,
				portfolio: [{ isin: AAPL, weight: 99 }],
			});
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
		expect(recordBody(res.body).detail).toBeUndefined();
	});

	it('T9-08 rejects malformed JSON with the malformed-json code', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send('{invalid json');
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-003',
		});
	});

	it('T9-09 rejects a body over the 100 KB limit with the too-large code', async () => {
		const portfolio = Array.from({ length: 3500 }, () => ({
			isin: AAPL,
			weight: 1,
		}));
		const bigBody = { side: 'BUY', amount: 100, portfolio };
		// Confirm the payload really exceeds express.json's 100 KB (102400 byte) bound.
		expect(JSON.stringify(bigBody).length).toBeGreaterThan(102400);
		const res = await request(app).post('/users/42/orders').send(bigBody);
		expect(res.status).toBe(413);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Content Too Large',
			status: 413,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-004',
		});
	});

	it('T9-10 returns a 404 problem card for an unknown route', async () => {
		const res = await request(app).get('/nope');
		expect(res.status).toBe(404);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			instance: '/nope',
			code: 'OS-0000-0000-0000-001',
		});
	});

	it('T9-11 rejects a one-paisa order that buys no shares with 422', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '0.01',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(res.status).toBe(422);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Unprocessable Content',
			status: 422,
			detail: 'Every line rounds to 0 shares',
			instance: '/users/42/orders',
			code: 'OS-OR01-1001-0000-007',
		});
	});

	it('T9-12 sanitises lowercase, spaces and numeric strings before placing the order', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'sell',
				amount: '100',
				portfolio: [
					{ isin: ' us0378331005 ', weight: 60, price: '50' },
					{ isin: 'US88160R1014', weight: 40 },
				],
			});
		expect(res.status).toBe(201);
		const order = orderBody(res.body);
		expect(order).toMatchObject({
			side: 'SELL',
			amount: '100',
			uninvestedRemainder: '0',
		});
		expect(lineOf(order.lines, AAPL)).toEqual({
			isin: AAPL,
			symbol: 'AAPL',
			weight: '60',
			price: '50',
			targetAmount: '60',
			amount: '60',
			quantity: '1.200',
		});
		expect(lineOf(order.lines, TSLA)).toEqual({
			isin: TSLA,
			symbol: 'TSLA',
			weight: '40',
			price: '100',
			targetAmount: '40',
			amount: '40',
			quantity: '0.400',
		});
	});

	it('T9-13 keeps a leading-zero user id distinct from the trimmed one', async () => {
		const created = await createChallengeOrder('0042');
		expect(created.userId).toBe('0042');
		const asOther = await request(app).get(
			`/users/42/orders/${created.orderId}`,
		);
		expect(asOther.status).toBe(404);
		expect(asOther.headers['content-type']).toMatch(
			/^application\/problem\+json/,
		);
		expect(recordBody(asOther.body).code).toBe('OS-OR03-1003-0000-005');
		const asOwner = await request(app).get(
			`/users/0042/orders/${created.orderId}`,
		);
		expect(asOwner.status).toBe(200);
		expect(orderBody(asOwner.body).userId).toBe('0042');
	});

	it('T9-14 returns 422 for a paused stock when inactive stocks are switched off', async () => {
		await db(TableName.STOCKS).where('isin', AAPL).update({ is_active: false });
		env.ALLOW_INACTIVE_STOCKS = false;
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});
		expect(res.status).toBe(422);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Unprocessable Content',
			status: 422,
			detail: 'Inactive stocks: US0378331005',
			instance: '/users/42/orders',
			code: 'OS-OR01-1001-0000-006',
		});
	});

	it('T9-15 buys whole shares and returns the leftover when decimals are 0', async () => {
		env.QUANTITY_DECIMALS = 0;
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100, price: 7 }],
			});
		expect(res.status).toBe(201);
		const order = orderBody(res.body);
		expect(order).toMatchObject({
			quantityPrecision: 0,
			uninvestedRemainder: '2',
		});
		expect(lineOf(order.lines, AAPL)).toMatchObject({
			quantity: '14',
			amount: '98',
		});
	});

	it('T9-16 returns an empty list and never another user orders', async () => {
		await createChallengeOrder('99');
		const res = await request(app).get('/users/42/orders');
		expect(res.status).toBe(200);
		expect(res.headers['content-type']).toMatch(/application\/json/);
		expect(recordBody(res.body)).toEqual({ orders: [], limit: 20, offset: 0 });
	});

	it('T9-17 pages past the newest order and returns the older two newest-first', async () => {
		vi.setSystemTime(new Date('2026-12-07T15:00:00.000Z'));
		await createChallengeOrder('42');
		vi.setSystemTime(new Date('2026-12-07T15:30:00.000Z'));
		await createChallengeOrder('42');
		vi.setSystemTime(new Date('2026-12-07T16:00:00.000Z'));
		await createChallengeOrder('42');
		const res = await request(app).get('/users/42/orders?limit=2&offset=1');
		expect(res.status).toBe(200);
		const list = listBody(res.body);
		expect(list.limit).toBe(2);
		expect(list.offset).toBe(1);
		expect(list.orders).toHaveLength(2);
		expect(list.orders[0].createdAt).toBe('2026-12-07T15:30:00.000Z');
		expect(list.orders[1].createdAt).toBe('2026-12-07T15:00:00.000Z');
	});

	it('T9-18 falls back to the default page settings for blank limit and offset', async () => {
		const res = await request(app).get('/users/42/orders?limit=&offset=');
		expect(res.status).toBe(200);
		const list = listBody(res.body);
		expect(list.limit).toBe(20);
		expect(list.offset).toBe(0);
	});

	it('T9-19 rejects limit over 100 with the list controller code and keeps the query', async () => {
		const res = await request(app).get('/users/42/orders?limit=101');
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/42/orders?limit=101',
			code: 'OS-OR02-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)?.limit).toBeDefined();
	});

	it('T9-20 rejects a non-digit user id on list with the list controller code', async () => {
		const res = await request(app).get('/users/abc/orders');
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/abc/orders',
			code: 'OS-OR02-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)?.userId).toBeDefined();
	});

	it('T9-21 returns 404 for a valid 18-digit id that does not exist', async () => {
		const res = await request(app).get('/users/42/orders/999999999999999999');
		expect(res.status).toBe(404);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			detail: 'Order not found',
			instance: '/users/42/orders/999999999999999999',
			code: 'OS-OR03-1003-0000-005',
		});
	});

	it('T9-22 rejects a non-digit user id on get-order with the get-order code', async () => {
		const res = await request(app).get('/users/abc/orders/179661780000000001');
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/abc/orders/179661780000000001',
			code: 'OS-OR03-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)?.userId).toBeDefined();
	});

	it('T9-23 lets the body validator win over a bad user id, so no controller code', async () => {
		const res = await request(app)
			.post('/users/abc/orders')
			.send({ side: 'HOLD', amount: 100, portfolio: [] });
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			status: 400,
			instance: '/users/abc/orders',
			code: 'OS-0000-0000-0000-002',
		});
		expect(fieldErrorsOf(res.body)).toBeDefined();
	});

	it('T9-24 rejects a non-JSON body as a 400 validation error', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'text/plain')
			.send('hello');
		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			type: 'about:blank',
			title: 'Bad Request',
			status: 400,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-002',
		});
		expect(recordBody(res.body).errors).toBeDefined();
	});

	it('T9-25 returns the 404 problem card for a wrong HTTP verb on an order address', async () => {
		const put = await request(app).put('/users/42/orders');
		expect(put.status).toBe(404);
		expect(put.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(put.body)).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			instance: '/users/42/orders',
			code: 'OS-0000-0000-0000-001',
		});
		const del = await request(app).delete(
			'/users/42/orders/179661780000000001',
		);
		expect(del.status).toBe(404);
		expect(del.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(del.body)).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			instance: '/users/42/orders/179661780000000001',
			code: 'OS-0000-0000-0000-001',
		});
	});

	it('T9-26 carries helmet headers and gzips a reply above the compression threshold', async () => {
		for (let i = 0; i < 5; i += 1) {
			await createChallengeOrder('42');
		}
		const res = await request(app)
			.get('/users/42/orders')
			.set('Accept-Encoding', 'gzip');
		expect(res.status).toBe(200);
		expect(res.headers['x-content-type-options']).toBe('nosniff');
		expect(res.headers['x-powered-by']).toBeUndefined();
		expect(res.headers['content-encoding']).toBe('gzip');
	});

	it('T9-27 logs the cause internally and returns a safe 500 when the database breaks', async () => {
		vi.spyOn(orderRepository, 'findById').mockRejectedValue(
			AppError.from(new Error('db down')).addContext({
				repository: 'order.findById',
			}),
		);
		const errorSpy = vi
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		const res = await request(app).get('/users/42/orders/179661780000000001');
		expect(res.status).toBe(500);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toEqual({
			type: 'about:blank',
			title: 'Internal Server Error',
			status: 500,
			instance: '/users/42/orders/179661780000000001',
			code: 'OS-OR03-1003-5203-000',
		});
		expect(JSON.stringify(res.body)).not.toContain('db down');
		expect(errorSpy).toHaveBeenCalledWith(
			'OS-OR03-1003-5203-000',
			expect.objectContaining({ message: 'db down' }),
		);
	});

	it('T9-28 carries the response-time header even on a not-found answer', async () => {
		const res = await request(app).get('/nope');
		expect(res.status).toBe(404);
		expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
	});

	it('T9-29 writes exactly one morgan log line for the request', async () => {
		const writeSpy = vi.spyOn(process.stdout, 'write');
		const res = await request(app).post('/users/42/orders').send(challengeBody);
		expect(res.status).toBe(201);
		const postLines = (): string[] =>
			writeSpy.mock.calls
				.map((call) => call[0])
				.filter((chunk): chunk is string => typeof chunk === 'string')
				.filter((line) => line.startsWith('POST /users/42/orders'));
		// morgan logs on the response 'finish' event, which can fire just after
		// supertest resolves; give it a few macrotasks to flush.
		for (let i = 0; i < 50 && postLines().length === 0; i += 1) {
			await new Promise((resolve) => setImmediate(resolve));
		}
		const lines = postLines();
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(/^POST \/users\/42\/orders 201 \d+\.\d{3}ms\n$/);
	});

	it('T10-27 answers the CORS preflight and allows the cross-origin request', async () => {
		const origin = 'https://partner.example';
		const preflight = await request(app)
			.options('/users/42/orders')
			.set('Origin', origin)
			.set('Access-Control-Request-Method', 'POST');
		expect(preflight.status).toBe(204);
		expect(preflight.headers['access-control-allow-origin']).toBe('*');
		expect(preflight.headers['access-control-allow-methods']).toBe(
			'GET,HEAD,PUT,PATCH,POST,DELETE',
		);
		const res = await request(app)
			.get('/users/42/orders')
			.set('Origin', origin);
		expect(res.status).toBe(200);
		expect(res.headers['access-control-allow-origin']).toBe('*');
	});

	it('T10-29 times and logs the CORS preflight like every other request', async () => {
		const writeSpy = vi.spyOn(process.stdout, 'write');
		const res = await request(app)
			.options('/users/42/orders')
			.set('Origin', 'https://partner.example')
			.set('Access-Control-Request-Method', 'POST');
		expect(res.status).toBe(204);
		expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
		const optionsLines = (): string[] =>
			writeSpy.mock.calls
				.map((call) => call[0])
				.filter((chunk): chunk is string => typeof chunk === 'string')
				.filter((line) => line.startsWith('OPTIONS /users/42/orders'));
		// morgan logs on the response 'finish' event, which can fire just after
		// supertest resolves; give it a few macrotasks to flush.
		for (let i = 0; i < 50 && optionsLines().length === 0; i += 1) {
			await new Promise((resolve) => setImmediate(resolve));
		}
		const lines = optionsLines();
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(
			/^OPTIONS \/users\/42\/orders 204 \d+\.\d{3}ms\n$/,
		);
	});

	it('T11-24 creates an order during the New York session', async () => {
		vi.setSystemTime(
			DateTime.fromISO('2026-12-07T15:00:00.000Z', { zone: 'utc' }).toJSDate(),
		);
		const res = await request(app).post('/users/42/orders').send(challengeBody);
		expect(res.status).toBe(201);
		const order = orderBody(res.body);
		expect(order.orderId).toMatch(/^1796655600000\d{5}$/);
		expect(order).toMatchObject({
			marketOpen: true,
			createdAt: '2026-12-07T15:00:00.000Z',
			executeAt: '2026-12-07T15:00:00.000Z',
		});
	});

	it('T11-42 preserves the spring DST execution time through create and read', async () => {
		vi.setSystemTime(
			DateTime.fromISO('2026-03-06T21:00:00.000Z', { zone: 'utc' }).toJSDate(),
		);
		const expected = {
			marketOpen: false,
			createdAt: '2026-03-06T21:00:00.000Z',
			executeAt: '2026-03-09T13:30:00.000Z',
		};
		const created = await request(app)
			.post('/users/42/orders')
			.send(challengeBody);
		expect(created.status).toBe(201);
		const order = orderBody(created.body);
		expect(order).toMatchObject(expected);
		const read = await request(app).get(`/users/42/orders/${order.orderId}`);
		expect(read.status).toBe(200);
		expect(orderBody(read.body)).toMatchObject(expected);
	});

	it('T12-13 rejects a script-tag ISIN without saving anything', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: '<script>alert(1)</script>', weight: 100 }],
			});

		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
		expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
			c: 2,
		});
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-14 rejects an unknown list filter', async () => {
		const path = '/users/42/orders?foo=1';
		const res = await request(app).get(path);

		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			code: 'OS-OR02-0000-0000-002',
			instance: path,
		});
	});

	it('T12-15 rejects an unknown quantity field without saving an order', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100, qty: 5 }],
			});

		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-29 adds a new stock from a normalized foreign ISIN', async () => {
		expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
			c: 2,
		});

		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: '  de0007164600  ', weight: 100 }],
			});

		expect(res.status).toBe(201);
		expect(orderBody(res.body).lines[0]).toMatchObject({
			isin: 'DE0007164600',
			symbol: 'DE0007164600',
			price: '100',
			quantity: '1.000',
			amount: '100',
		});
		expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
			c: 3,
		});
		expect(
			await db(TableName.STOCKS)
				.where('isin', 'DE0007164600')
				.first('isin', 'created_by_user_id'),
		).toEqual({ isin: 'DE0007164600', created_by_user_id: '42' });
	});

	it('T12-30 rejects bad check digits and SQL-looking ISINs without writes', async () => {
		for (const isin of ['US0378331006', "X'; DROP TABLE orders;--"]) {
			const res = await request(app)
				.post('/users/42/orders')
				.send({
					side: 'BUY',
					amount: '100',
					portfolio: [{ isin, weight: 100 }],
				});

			expect(res.status).toBe(400);
			expect(res.headers['content-type']).toMatch(
				/^application\/problem\+json/,
			);
			expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
			expect(fieldErrorsOf(res.body)?.portfolio).toBeDefined();
			expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
				c: 2,
			});
			expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
				c: 0,
			});
		}
	});

	it('T12-31 rejects an extra user ID without saving an order', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				userId: '99',
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100 }],
			});

		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-32 rejects an unknown sort key alongside a valid limit', async () => {
		const path = '/users/42/orders?limit=10&sort=asc';
		const res = await request(app).get(path);

		expect(res.status).toBe(400);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body)).toMatchObject({
			code: 'OS-OR02-0000-0000-002',
			instance: path,
		});
	});

	it('T12-33 rejects an oversized JSON body before ISIN validation', async () => {
		const json = JSON.stringify({
			side: 'BUY',
			amount: '100',
			portfolio: [{ isin: 'QAZZ000000', weight: 100 }],
		});
		const body = json.padEnd(102401, ' ');
		expect(Buffer.byteLength(body)).toBe(102401);

		const res = await request(app)
			.post('/users/42/orders')
			.set('Content-Type', 'application/json')
			.send(body);

		expect(res.status).toBe(413);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-004');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-35 rejects the whole order when only one ISIN is invalid', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [
					{ isin: AAPL, weight: 50 },
					{ isin: 'US88160R1015', weight: 50 },
				],
			});

		expect(res.status).toBe(400);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(res.body)?.portfolio).toContain('Invalid ISIN');
		expect(await db(TableName.STOCKS).count({ c: '*' }).first()).toEqual({
			c: 2,
		});
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-36 reports an unknown top-level key as a form error', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: AAPL, weight: 100 }],
				extra: 1,
			});

		expect(res.status).toBe(400);
		expect(recordBody(res.body)).toMatchObject({
			code: 'OS-0000-0000-0000-002',
			errors: { formErrors: ['Unrecognized key: "extra"'] },
		});
		expect(fieldErrorsOf(res.body)).toBeDefined();
		expect(fieldErrorsOf(res.body)).not.toHaveProperty('extra');
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-37 rejects a numeric ISIN before storing an order', async () => {
		const res = await request(app)
			.post('/users/42/orders')
			.send({
				side: 'BUY',
				amount: '100',
				portfolio: [{ isin: 37833100, weight: 100 }],
			});

		expect(res.status).toBe(400);
		expect(recordBody(res.body).code).toBe('OS-0000-0000-0000-002');
		expect(fieldErrorsOf(res.body)?.portfolio).toContain(
			'Invalid input: expected string, received number',
		);
		expect(await db(TableName.ORDERS).count({ c: '*' }).first()).toEqual({
			c: 0,
		});
	});

	it('T12-38 ignores unknown query keys when fetching one order', async () => {
		const order = await createChallengeOrder('42');
		const path = `/users/42/orders/${order.orderId}`;
		const withQuery = await request(app).get(path + '?foo=1');
		const plain = await request(app).get(path);

		expect(withQuery.status).toBe(200);
		expect(plain.status).toBe(200);
		expect(orderBody(withQuery.body)).toEqual(orderBody(plain.body));
	});
});
