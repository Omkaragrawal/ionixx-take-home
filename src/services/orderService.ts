import { BigNumber } from 'bignumber.js';
import { DateTime } from 'luxon';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { withContext } from 'errors/withContext';
import { orderLineRepository } from 'repositories/orderLineRepository';
import { orderRepository } from 'repositories/orderRepository';
import { stockRepository } from 'repositories/stockRepository';
import { BaseService } from 'services/baseService';
import { getExecutionWindow } from 'tools/executionTime';
import { splitOrder } from 'tools/splitOrder';
import { DEFAULT_STOCK_PRICE } from 'types/constants/database';
import type { Order } from 'types/database/order';
import type { StoredOrderLine } from 'types/database/orderLine';
import type { Stock } from 'types/database/stock';
import type { CreateOrderBody } from 'types/schemas/order';
import type {
	OrderLineResponse,
	OrderResponse,
	OrderSettings,
} from 'types/services/order';
import type { SplitLineInput } from 'types/tools/splitOrder';

// Drivers hand back decimals as JS numbers (SQLite stores them as floats; pg
// NUMERIC is parsed with Number), so round to the column scale to drop float noise.
const SCALE = { order: 2, weight: 4, price: 4, target: 8, amount: 12 };

// Round a stored decimal to its column scale (see SCALE).
const decimalAt = (value: number, scale: number): BigNumber =>
	new BigNumber(value).decimalPlaces(scale);

// Drivers give a Date (pg), epoch ms (app-written SQLite rows) or SQLite's
// DEFAULT 'YYYY-MM-DD HH:MM:SS' text; ISO text is read too.
const toUtcIso = (value: Date | number | string): string => {
	let dateTime: DateTime;
	if (value instanceof Date) {
		dateTime = DateTime.fromJSDate(value, { zone: 'utc' });
	} else if (typeof value === 'number') {
		dateTime = DateTime.fromMillis(value, { zone: 'utc' });
	} else {
		dateTime = DateTime.fromISO(value, { zone: 'utc' });
		if (!dateTime.isValid) {
			dateTime = DateTime.fromSQL(value, { zone: 'utc' });
		}
	}
	const iso = dateTime.toISO();
	if (iso === null) {
		throw new AppError(ErrorCodes.INTERNAL);
	}
	return iso;
};

// Builds an order response from its row and lines; remainder is amount minus line amounts.
const buildOrderResponse = (
	order: Order,
	lines: StoredOrderLine[],
): OrderResponse => {
	const quantityPrecision = order.quantity_precision;
	const amounts = lines.map((line) => decimalAt(line.amount, SCALE.amount));
	const spent = amounts.reduce(
		(sum, amount) => sum.plus(amount),
		new BigNumber(0),
	);
	const orderAmount = decimalAt(order.amount, SCALE.order);
	const lineResponses = lines.map((line, index): OrderLineResponse => ({
		isin: line.isin,
		symbol: line.ticker,
		weight: decimalAt(line.weight, SCALE.weight).toString(),
		price: decimalAt(line.price, SCALE.price).toString(),
		targetAmount: decimalAt(line.target_amount, SCALE.target).toString(),
		amount: amounts[index].toString(),
		quantity: new BigNumber(line.quantity).toFixed(quantityPrecision),
	}));
	const executeAt = toUtcIso(order.execute_at);
	const createdAt = toUtcIso(order.created_at);
	return {
		orderId: order.id.toString(),
		userId: order.user_id,
		side: order.side,
		amount: orderAmount.toString(),
		uninvestedRemainder: orderAmount.minus(spent).toString(),
		quantityPrecision,
		executeAt,
		marketOpen: executeAt === createdAt,
		createdAt,
		lines: lineResponses,
	};
};

// Places orders and reads them back for their owner.
export class OrderService extends BaseService {
	// Reads and checks run first; only the writes share one transaction, which uses
	// only trx (the in-memory pool has one connection).
	/* eslint-disable @typescript-eslint/max-params -- service signature: userId, body, settings, now */
	@withContext('order.placeOrder')
	public async placeOrder(
		userId: string,
		body: CreateOrderBody,
		settings: OrderSettings,
		now: DateTime,
	): Promise<OrderResponse> {
		const isins = body.portfolio.map((item) => item.isin);
		// db is free here: no transaction is open yet.
		const known = await stockRepository.findByIsins(db, isins);
		const stockByIsin = new Map<string, Stock>();
		for (const stock of known) {
			stockByIsin.set(stock.isin, stock);
		}

		// Block inactive stocks only when the operator setting forbids them, in
		// portfolio order. Only a known stock can be inactive.
		if (!settings.allowInactiveStocks) {
			const inactive = body.portfolio
				.filter((item) => {
					const stock = stockByIsin.get(item.isin);
					return stock !== undefined && !stock.is_active;
				})
				.map((item) => item.isin);
			if (inactive.length > 0) {
				throw new AppError(
					ErrorCodes.INACTIVE_STOCKS,
					`Inactive stocks: ${inactive.join(', ')}`,
				);
			}
		}

		// Price is the partner's if sent, otherwise the stored price; a new stock
		// has the default price.
		const splitInputs: SplitLineInput[] = body.portfolio.map((item) => ({
			isin: item.isin,
			weight: item.weight,
			price:
				item.price ??
				new BigNumber(stockByIsin.get(item.isin)?.price ?? DEFAULT_STOCK_PRICE),
		}));
		const split = splitOrder(
			body.amount,
			splitInputs,
			settings.quantityDecimals,
		);

		if (split.lines.every((line) => line.quantity.isZero())) {
			throw new AppError(
				ErrorCodes.AMOUNT_TOO_SMALL,
				'Every line rounds to 0 shares',
			);
		}

		const { executeAt } = getExecutionWindow(now);

		const saved = await db.transaction(async (trx) => {
			await stockRepository.insertMissing(trx, isins, userId);
			// Read again for the stock ids; prices and the split stay from the first read.
			const stocks = await stockRepository.findByIsins(trx, isins);
			const stockIdByIsin = new Map(
				stocks.map((stock) => [stock.isin, stock.id]),
			);
			const order = await orderRepository.insert(trx, {
				user_id: userId,
				side: body.side,
				amount: body.amount.toString(),
				quantity_precision: settings.quantityDecimals,
				execute_at: executeAt.toJSDate(),
				created_at: now.toJSDate(),
			});
			const rows = split.lines.map((line) => {
				const stockId = stockIdByIsin.get(line.isin);
				if (stockId === undefined) {
					throw new AppError(ErrorCodes.INTERNAL);
				}
				return {
					order_id: order.id,
					user_id: userId,
					stock_id: stockId,
					weight: line.weight.toString(),
					price: line.price.toString(),
					target_amount: line.targetAmount.toString(),
					quantity: line.quantity.toString(),
					amount: line.amount.toString(),
				};
			});
			const inserted = await orderLineRepository.insertMany(trx, rows);
			// Join inside the transaction, so a line with an unknown stock rolls it all back.
			const stockById = new Map(stocks.map((stock) => [stock.id, stock]));
			const lines = inserted.map((line): StoredOrderLine => {
				const stock = stockById.get(line.stock_id);
				if (stock === undefined) {
					throw new AppError(ErrorCodes.INTERNAL);
				}
				return { ...line, isin: stock.isin, ticker: stock.ticker };
			});
			return { order, lines };
		});

		// Formatted after the commit.
		return buildOrderResponse(saved.order, saved.lines);
	}
	/* eslint-enable @typescript-eslint/max-params */

	// A user's orders, newest first, with each order's lines nested in page order.
	// One findByOrderIds call covers the whole page.
	@withContext('order.listOrders')
	public async listOrders(
		userId: string,
		query: { limit: number; offset: number },
	): Promise<OrderResponse[]> {
		const orders = await orderRepository.findByUser(
			db,
			userId,
			query.limit,
			query.offset,
		);
		const orderIds = orders.map((order) => order.id);
		const lines = await orderLineRepository.findByOrderIds(
			db,
			userId,
			orderIds,
		);
		const linesByOrderId = new Map<bigint, StoredOrderLine[]>();
		for (const line of lines) {
			const list = linesByOrderId.get(line.order_id) ?? [];
			list.push(line);
			linesByOrderId.set(line.order_id, list);
		}
		return orders.map((order) =>
			buildOrderResponse(order, linesByOrderId.get(order.id) ?? []),
		);
	}

	// One order and its lines, but only for the owning user; anything else is 404.
	@withContext('order.getOrder')
	public async getOrder(
		userId: string,
		orderId: bigint,
	): Promise<OrderResponse> {
		const order = await orderRepository.findById(db, orderId);
		// Missing or owned by another user: both are a 404 that leaks nothing.
		if (order?.user_id !== userId) {
			throw new AppError(ErrorCodes.ORDER_NOT_FOUND, 'Order not found');
		}
		const lines = await orderLineRepository.findByOrderIds(db, userId, [
			orderId,
		]);
		return buildOrderResponse(order, lines);
	}
}

export const orderService = new OrderService();
