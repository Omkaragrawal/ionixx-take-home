import type { Knex } from 'knex';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { createIds } from 'tools/id';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type { RepositoryCode } from 'types/errors/appError';

export const withRepositoryContext = async <R>(
	key: RepositoryCode,
	fn: () => Promise<R>,
): Promise<R> => {
	try {
		return await fn();
	} catch (error) {
		throw AppError.from(error).addContext({ repository: key });
	}
};

export const assignBigintColumns = <TOut>(
	row: object,
	columns: readonly string[],
): TOut => {
	const source = row as Record<string, unknown>;
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(source)) {
		if (!key.endsWith('_text')) {
			result[key] = value;
		}
	}
	for (const column of columns) {
		result[column] = BigInt(source[`${column}_text`] as string);
	}
	// The one boundary cast: knex can't type a generic table's rows; tests check the shapes.
	return result as TOut;
};

// A shared base repository: stamps generated ids, inserts in chunks, reads
// bigints back exactly and wraps errors. Each table builds on it and adds its
// own queries.
export const createBaseRepository = <
	TRow extends { id: bigint },
	TInsert extends { id: bigint },
>(options: {
	table: string;
	bigintColumns: readonly (keyof TRow & string)[];
	codes: {
		insert: RepositoryCode;
		insertMany: RepositoryCode;
		findById: RepositoryCode;
	};
}): {
	insert: (executor: Knex, row: Omit<TInsert, 'id'>) => Promise<TRow>;
	insertMany: (
		executor: Knex,
		rows: readonly Omit<TInsert, 'id'>[],
	) => Promise<TRow[]>;
	findById: (executor: Knex, id: bigint) => Promise<TRow | undefined>;
} => {
	const { table, bigintColumns, codes } = options;

	// '*' plus a CAST-to-text alias for each bigint column, so reads stay exact.
	const selectColumns = (executor: Knex): (string | Knex.Raw)[] => [
		'*',
		...bigintColumns.map((column) =>
			executor.raw(`CAST(${column} AS TEXT) as ${column}_text`),
		),
	];

	// No error wrapper: insert and insertMany each add their own location code.
	const insertManyInternal = async (
		executor: Knex,
		rows: readonly Omit<TInsert, 'id'>[],
	): Promise<TRow[]> => {
		const ids = createIds(rows.length);
		const stamped = rows.map((row, index) => ({ ...row, id: ids[index] }));
		const inserted: TRow[] = [];
		for (let i = 0; i < stamped.length; i += INSERT_CHUNK_SIZE) {
			const returned = await executor(table)
				.insert(stamped.slice(i, i + INSERT_CHUNK_SIZE))
				.returning<Record<string, unknown>[]>(selectColumns(executor));
			for (const row of returned) {
				inserted.push(assignBigintColumns<TRow>(row, bigintColumns));
			}
		}
		// RETURNING order is not guaranteed; sort by the exact bigint id.
		inserted.sort((a, b) => {
			if (a.id < b.id) {
				return -1;
			}
			if (a.id > b.id) {
				return 1;
			}
			return 0;
		});
		return inserted;
	};

	const insertMany = (
		executor: Knex,
		rows: readonly Omit<TInsert, 'id'>[],
	): Promise<TRow[]> =>
		withRepositoryContext(codes.insertMany, async () => {
			if (rows.length === 0) {
				return [];
			}
			return insertManyInternal(executor, rows);
		});

	const insert = (executor: Knex, row: Omit<TInsert, 'id'>): Promise<TRow> =>
		withRepositoryContext(codes.insert, async () => {
			const inserted = (await insertManyInternal(executor, [row])).at(0);
			if (inserted === undefined) {
				throw new AppError(ErrorCodes.INTERNAL);
			}
			return inserted;
		});

	const findById = (executor: Knex, id: bigint): Promise<TRow | undefined> =>
		withRepositoryContext(codes.findById, async () => {
			// Bind id as text (knex's Value type has no bigint) but compare bare so the
			// primary-key index is used: SQLite coerces via the column's INTEGER
			// affinity, pg coerces the untyped param to bigint, so the match is exact.
			const rows = await executor(table)
				.whereRaw('id = ?', [id.toString()])
				.select<Record<string, unknown>[]>(selectColumns(executor));
			const row = rows.at(0);
			return row === undefined ? undefined : (
					assignBigintColumns<TRow>(row, bigintColumns)
				);
		});

	return { insert, insertMany, findById };
};
