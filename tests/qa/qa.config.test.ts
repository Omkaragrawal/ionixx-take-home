import type { Knex } from 'knex';
import { afterEach, describe, expect, it, vi } from 'vitest';

// config.ts reads process.env directly (the knex CLI path has no env.ts), so these
// cases set env vars, reset the module registry and re-import it per case.
const ORIGINAL = process.env;
const CONFIG_KEYS = [
	'DB_CLIENT',
	'PG_URL',
	'PGHOST',
	'PGPORT',
	'PGUSER',
	'PGPASSWORD',
	'PGDATABASE',
	'SQLITE_FILE',
] as const;

const loadConfig = async (
	vars: Record<string, string>,
): Promise<Knex.Config> => {
	process.env = { ...ORIGINAL };
	for (const key of CONFIG_KEYS) {
		delete process.env[key];
	}
	Object.assign(process.env, vars);
	vi.resetModules();
	return (await import('database/config')).default;
};

describe('QA database config (module re-import)', () => {
	afterEach(() => {
		process.env = ORIGINAL;
		vi.resetModules();
	});

	it('QA-50 prefers a full PG_URL and defaults host and port from the parts', async () => {
		const withUrl = await loadConfig({
			DB_CLIENT: 'pg',
			PG_URL: 'postgres://u:p@db.example:5433/prod',
			PGHOST: 'ignored',
			PGUSER: 'ignored',
		});
		expect(withUrl.client).toBe('pg');
		expect(withUrl.connection).toBe('postgres://u:p@db.example:5433/prod');

		const withParts = await loadConfig({
			DB_CLIENT: 'pg',
			PGUSER: 'u',
			PGPASSWORD: 'p',
			PGDATABASE: 'd',
		});
		expect(withParts.client).toBe('pg');
		expect(withParts.connection).toEqual({
			host: 'localhost',
			port: 5432,
			user: 'u',
			password: 'p',
			database: 'd',
		});
	});

	it('QA-57 normalises padded and blank database settings', async () => {
		const padded = await loadConfig({
			DB_CLIENT: ' pg ',
			PGUSER: 'u',
			PGPASSWORD: 'p',
			PGDATABASE: 'd',
		});
		expect(padded.client).toBe('pg');

		const blanks = await loadConfig({
			DB_CLIENT: 'pg',
			PG_URL: '   ',
			PGPORT: '',
			PGUSER: 'u',
			PGPASSWORD: 'p',
			PGDATABASE: 'd',
		});
		expect(blanks.client).toBe('pg');
		expect(blanks.connection).toEqual({
			host: 'localhost',
			port: 5432,
			user: 'u',
			password: 'p',
			database: 'd',
		});
	});
});
