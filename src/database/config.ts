import type { Knex } from 'knex';
import pg from 'pg';

const client = (process.env.DB_CLIENT ?? 'sqlite').toLowerCase();

// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- '' or all-whitespace must fall back to ':memory:'
const sqliteFile = process.env.SQLITE_FILE?.trim() || ':memory:';

export const parseInt8 = (value: string): bigint => BigInt(value);

if (client === 'pg') {
	pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
	pg.types.setTypeParser(pg.types.builtins.INT8, parseInt8);
}

const shared = {
	// knex interpolates a failed query's bindings into the error message and throws
	// on a bigint binding (str.replace is not a function), hiding the real DB error.
	compileSqlOnError: false,
	migrations: {
		directory: 'src/database/migrations',
		extension: 'ts',
		loadExtensions: ['.ts'],
	},
	seeds: {
		directory: 'src/database/seeds',
		extension: 'ts',
		loadExtensions: ['.ts'],
	},
} satisfies Pick<Knex.Config, 'migrations' | 'seeds' | 'compileSqlOnError'>;

const config: Knex.Config =
	client === 'pg' ?
		{
			client: 'pg',
			connection: process.env.PG_URL ?? {
				host: process.env.PGHOST ?? 'localhost',
				port: Number(process.env.PGPORT ?? 5432),
				user: process.env.PGUSER,
				password: process.env.PGPASSWORD,
				database: process.env.PGDATABASE,
			},
			...shared,
		}
	:	{
			client: 'better-sqlite3',
			connection: { filename: sqliteFile },
			useNullAsDefault: true,
			// :memory: data lives in one connection; pin the pool to it (knex's SQLite default, made explicit)
			...(sqliteFile === ':memory:' ? { pool: { min: 1, max: 1 } } : {}),
			...shared,
		};

export default config;
