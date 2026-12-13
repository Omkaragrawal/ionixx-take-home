import type { Knex } from 'knex';

import {
	assignBigintColumns,
	createBaseRepository,
	withRepositoryContext,
} from 'repositories/baseRepository';
import type { Order, OrderInsert } from 'types/database/order';
import { TableName } from 'types/enums/tableName';

const base = createBaseRepository<Order, OrderInsert>({
	table: TableName.ORDERS,
	bigintColumns: ['id'],
	codes: {
		insert: 'order.insert',
		insertMany: 'order.insertMany',
		findById: 'order.findById',
	},
});

// A user's orders, newest first; same-time ties go to the larger id.
/* eslint-disable @typescript-eslint/max-params -- repo signature: executor plus 3 positional paging args */
const findByUser = (
	executor: Knex,
	userId: string,
	limit: number,
	offset: number,
): Promise<Order[]> =>
	withRepositoryContext('order.findByUser', async () => {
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
	});
/* eslint-enable @typescript-eslint/max-params */

export const orderRepository = {
	insert: base.insert,
	findById: base.findById,
	findByUser,
};
