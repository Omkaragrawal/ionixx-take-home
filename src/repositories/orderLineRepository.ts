import type { Knex } from 'knex';

import { withContext } from 'errors/withContext';
import {
	assignBigintColumns,
	BaseRepository,
} from 'repositories/baseRepository';
import type {
	OrderLine,
	OrderLineInsert,
	StoredOrderLine,
} from 'types/database/orderLine';
import { TableName } from 'types/enums/tableName';

// The order_lines table: the base's table methods plus lines by order.
export class OrderLineRepository extends BaseRepository<
	OrderLine,
	OrderLineInsert
> {
	protected readonly table = TableName.ORDER_LINES;

	protected readonly bigintColumns = ['id', 'order_id', 'stock_id'] as const;

	protected readonly codes = {
		insert: 'orderLine.insert',
		insertMany: 'orderLine.insertMany',
		findById: 'orderLine.findById',
	} as const;

	// A user's lines for these orders, with stock isin and ticker, in id order.
	@withContext('orderLine.findByOrderIds')
	public async findByOrderIds(
		executor: Knex,
		userId: string,
		orderIds: bigint[],
	): Promise<StoredOrderLine[]> {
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
			.select<Record<string, unknown>[]>(
				`${TableName.ORDER_LINES}.*`,
				executor.raw(`CAST(${TableName.ORDER_LINES}.id AS TEXT) as id_text`),
				executor.raw(
					`CAST(${TableName.ORDER_LINES}.order_id AS TEXT) as order_id_text`,
				),
				executor.raw(
					`CAST(${TableName.ORDER_LINES}.stock_id AS TEXT) as stock_id_text`,
				),
				`${TableName.STOCKS}.isin`,
				`${TableName.STOCKS}.ticker`,
			);
		return rows.map((row) =>
			assignBigintColumns<StoredOrderLine>(row, ['id', 'order_id', 'stock_id']),
		);
	}
}

export const orderLineRepository = new OrderLineRepository();
