import type { Knex } from 'knex';

import { AppError } from 'errors/AppError';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type { Stock, StockInsert } from 'types/database/stock';
import { TableName } from 'types/enums/tableName';

// Adds new isins as stocks; ON CONFLICT DO NOTHING makes repeats and races safe.
const insertMissing = async (
	executor: Knex,
	isins: string[],
	createdByUserId: string,
): Promise<void> => {
	try {
		if (isins.length === 0) {
			return;
		}
		const rows: StockInsert[] = isins.map((isin) => ({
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
	} catch (error) {
		throw AppError.from(error).addContext({ repository: 'stockInsertMissing' });
	}
};

// Stored stocks for these isins.
const findByIsins = async (
	executor: Knex,
	isins: string[],
): Promise<Stock[]> => {
	try {
		if (isins.length === 0) {
			return [];
		}
		return await executor(TableName.STOCKS).whereIn('isin', isins);
	} catch (error) {
		throw AppError.from(error).addContext({ repository: 'stockFindByIsins' });
	}
};

export const stockRepository = { insertMissing, findByIsins };
