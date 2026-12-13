import type { Knex } from 'knex';

import { withContext } from 'errors/withContext';
import {
	assignBigintColumns,
	BaseRepository,
} from 'repositories/baseRepository';
import type { Order, OrderInsert } from 'types/database/order';
import { TableName } from 'types/enums/tableName';

// The orders table: the base's table methods plus a user's order history.
export class OrderRepository extends BaseRepository<Order, OrderInsert> {
	protected readonly table = TableName.ORDERS;

	protected readonly bigintColumns = ['id'] as const;

	protected readonly codes = {
		insert: 'order.insert',
		insertMany: 'order.insertMany',
		findById: 'order.findById',
	} as const;

	// A user's orders, newest first; same-time ties go to the larger id.
	/* eslint-disable @typescript-eslint/max-params -- repo signature: executor plus 3 positional paging args */
	@withContext('order.findByUser')
	public async findByUser(
		executor: Knex,
		userId: string,
		limit: number,
		offset: number,
	): Promise<Order[]> {
		const rows = await executor(TableName.ORDERS)
			.where('user_id', userId)
			.orderBy('created_at', 'desc')
			.orderBy('id', 'desc')
			.limit(limit)
			.offset(offset)
			.select<Record<string, unknown>[]>(
				'*',
				executor.raw('CAST(id AS TEXT) as id_text'),
			);
		return rows.map((row) => assignBigintColumns<Order>(row, ['id']));
	}
	/* eslint-enable @typescript-eslint/max-params */
}

export const orderRepository = new OrderRepository();
