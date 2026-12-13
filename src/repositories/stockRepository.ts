import type { Knex } from 'knex';

import {
	assignBigintColumns,
	withRepositoryContext,
} from 'repositories/baseRepository';
import { createIds } from 'tools/id';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type { Stock, StockInsert } from 'types/database/stock';
import { TableName } from 'types/enums/tableName';

// Adds new isins as stocks with fresh ids; ON CONFLICT DO NOTHING makes repeats
// and races safe (an ignored row just drops its id).
const insertMissing = (
	executor: Knex,
	isins: string[],
	createdByUserId: string,
): Promise<void> =>
	withRepositoryContext('stock.insertMissing', async () => {
		if (isins.length === 0) {
			return;
		}
		const ids = createIds(isins.length);
		const rows: StockInsert[] = isins.map((isin, index) => ({
			id: ids[index],
			isin,
			ticker: isin,
			company_name: isin,
			created_by_user_id: createdByUserId,
		}));
		// Inserts in chunks of 500 (SQLite limit).
		for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
			await executor(TableName.STOCKS)
				.insert(rows.slice(i, i + INSERT_CHUNK_SIZE))
				.onConflict('isin')
				.ignore();
		}
	});

// Stored stocks for these isins, with the exact bigint id.
const findByIsins = (executor: Knex, isins: string[]): Promise<Stock[]> =>
	withRepositoryContext('stock.findByIsins', async () => {
		if (isins.length === 0) {
			return [];
		}
		const rows = await executor(TableName.STOCKS)
			.whereIn('isin', isins)
			.select<Record<string, unknown>[]>(
				'*',
				executor.raw('CAST(id AS TEXT) as id_text'),
			);
		return rows.map((row) => assignBigintColumns<Stock>(row, ['id']));
	});

export const stockRepository = { insertMissing, findByIsins };
