import type { Knex } from 'knex';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type {
	OrderLine,
	OrderLineInsert,
	StoredOrderLine,
} from 'types/database/orderLine';
import { TableName } from 'types/enums/tableName';

// Turns the CAST-to-text order_id back into an exact bigint (SQLite would round it).
const withExactOrderId = <T extends { order_id_text: string }>(
	row: T,
): Omit<T, 'order_id_text'> & { order_id: bigint } => {
	const { order_id_text, ...rest } = row;
	return { ...rest, order_id: BigInt(order_id_text) };
};

// Inserts in chunks of 500 (SQLite limit). Use a transaction for all-or-nothing.
const insertReturning = async (
	executor: Knex,
	rows: OrderLineInsert[],
): Promise<OrderLine[]> => {
	const inserted: OrderLine[] = [];
	for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
		const insertedRows = await executor(TableName.ORDER_LINES)
			.insert(rows.slice(i, i + INSERT_CHUNK_SIZE))
			.returning<(OrderLine & { order_id_text: string })[]>([
				'*',
				executor.raw('CAST(order_id AS TEXT) as order_id_text'),
			]);
		for (const row of insertedRows) {
			inserted.push(withExactOrderId(row));
		}
	}
	inserted.sort((a, b) => a.id - b.id); // RETURNING order is not guaranteed
	return inserted;
};

// Inserts and returns the rows; an empty list skips the query.
const insertMany = async (
	executor: Knex,
	rows: OrderLineInsert[],
): Promise<OrderLine[]> => {
	try {
		if (rows.length === 0) {
			return [];
		}
		return await insertReturning(executor, rows);
	} catch (error) {
		throw AppError.from(error).addContext({
			repository: 'orderLineInsertMany',
		});
	}
};

const insert = async (
	executor: Knex,
	row: OrderLineInsert,
): Promise<OrderLine> => {
	try {
		// RETURNING should always give one row; fail loudly if it doesn't.
		const inserted = (await insertReturning(executor, [row])).at(0);
		if (inserted === undefined) {
			throw new AppError(ErrorCodes.INTERNAL);
		}
		return inserted;
	} catch (error) {
		throw AppError.from(error).addContext({ repository: 'orderLineInsert' });
	}
};

// A user's order ids, newest first. Sorts by the numeric order_id, not the text copy.
/* eslint-disable @typescript-eslint/max-params -- repo signature: executor plus 3 positional paging args */
const findOrderIds = async (
	executor: Knex,
	userId: string,
	limit: number,
	offset: number,
): Promise<bigint[]> => {
	try {
		const rows = await executor(TableName.ORDER_LINES)
			.where('user_id', userId)
			.groupBy('order_id')
			.max({ created_at: 'created_at' })
			.orderBy('created_at', 'desc')
			.orderBy('order_id', 'desc')
			.limit(limit)
			.offset(offset)
			.select<{ order_id_text: string }[]>(
				executor.raw('CAST(order_id AS TEXT) as order_id_text'),
			);
		return rows.map((row) => BigInt(row.order_id_text));
	} catch (error) {
		throw AppError.from(error).addContext({
			repository: 'orderLineFindOrderIds',
		});
	}
};
/* eslint-enable @typescript-eslint/max-params */

// A user's lines for these orders, with stock isin and ticker, in id order.
const findByOrderIds = async (
	executor: Knex,
	userId: string,
	orderIds: bigint[],
): Promise<StoredOrderLine[]> => {
	try {
		if (orderIds.length === 0) {
			return [];
		}
		const rows = await executor(TableName.ORDER_LINES)
			.join(
				TableName.STOCKS,
				`${TableName.STOCKS}.id`,
				`${TableName.ORDER_LINES}.stock_id`,
			)
			.where(`${TableName.ORDER_LINES}.user_id`, userId)
			.whereIn('order_id', orderIds)
			.orderBy(`${TableName.ORDER_LINES}.id`, 'asc')
			.select<
				(OrderLine & { isin: string; ticker: string; order_id_text: string })[]
			>(
				`${TableName.ORDER_LINES}.*`,
				executor.raw(
					`CAST(${TableName.ORDER_LINES}.order_id AS TEXT) as order_id_text`,
				),
				`${TableName.STOCKS}.isin`,
				`${TableName.STOCKS}.ticker`,
			);
		return rows.map((row) => withExactOrderId(row));
	} catch (error) {
		throw AppError.from(error).addContext({
			repository: 'orderLineFindByOrderIds',
		});
	}
};

export const orderLineRepository = {
	insertMany,
	insert,
	findOrderIds,
	findByOrderIds,
};
