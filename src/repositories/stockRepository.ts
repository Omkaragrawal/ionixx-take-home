import type { Knex } from 'knex';

import { withContext } from 'errors/withContext';
import { assignBigintColumns, Repository } from 'repositories/baseRepository';
import { createIds } from 'tools/id';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type { Stock, StockInsert } from 'types/database/stock';
import { TableName } from 'types/enums/tableName';

// The stocks table. It skips BaseRepository's table methods: inserts need onConflict.
export class StockRepository extends Repository {
	// Adds new isins as stocks with fresh ids; ON CONFLICT DO NOTHING makes repeats
	// and races safe (an ignored row just drops its id).
	@withContext('stock.insertMissing')
	public async insertMissing(
		executor: Knex,
		isins: string[],
		createdByUserId: string,
	): Promise<void> {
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
	}

	// Stored stocks for these isins, with the exact bigint id.
	@withContext('stock.findByIsins')
	public async findByIsins(executor: Knex, isins: string[]): Promise<Stock[]> {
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
	}
}

export const stockRepository = new StockRepository();
