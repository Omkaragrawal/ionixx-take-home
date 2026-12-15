import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import viteConfig, { alias } from '../vitest.config.ts';
import { EnvSchema } from 'env';
import { EnvKey } from 'types/enums/env';

describe('EnvSchema parsing', () => {
	it('T1-01 applies safe defaults when nothing is provided', () => {
		const parsed = EnvSchema.parse({});
		expect(parsed.QUANTITY_DECIMALS).toBe(3);
		expect(parsed.ALLOW_INACTIVE_STOCKS).toBe(true);
		expect(parsed.SQLITE_FILE).toBeUndefined();
	});

	it('T1-02 coerces QUANTITY_DECIMALS text into a number', () => {
		const parsed = EnvSchema.parse({ QUANTITY_DECIMALS: '8' });
		expect(parsed.QUANTITY_DECIMALS).toBe(8);
		expect(typeof parsed.QUANTITY_DECIMALS).toBe('number');
	});

	it('T1-03 rejects QUANTITY_DECIMALS above 8', () => {
		expect(EnvSchema.safeParse({ QUANTITY_DECIMALS: '9' }).success).toBe(false);
	});

	it('T1-04 rejects negative QUANTITY_DECIMALS', () => {
		expect(EnvSchema.safeParse({ QUANTITY_DECIMALS: '-1' }).success).toBe(
			false,
		);
	});

	it('T1-05 rejects a non-integer QUANTITY_DECIMALS', () => {
		expect(EnvSchema.safeParse({ QUANTITY_DECIMALS: '2.5' }).success).toBe(
			false,
		);
	});

	it('T1-06 turns ALLOW_INACTIVE_STOCKS off for "false"', () => {
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: 'false' }).ALLOW_INACTIVE_STOCKS,
		).toBe(false);
	});

	it('T1-12 keeps QUANTITY_DECIMALS of 0 instead of defaulting', () => {
		expect(EnvSchema.parse({ QUANTITY_DECIMALS: '0' }).QUANTITY_DECIMALS).toBe(
			0,
		);
	});

	it('T1-13 treats an empty QUANTITY_DECIMALS as unset (default 3)', () => {
		expect(EnvSchema.parse({ QUANTITY_DECIMALS: '' }).QUANTITY_DECIMALS).toBe(
			3,
		);
	});

	it('T1-14 treats a whitespace QUANTITY_DECIMALS as unset (default 3)', () => {
		expect(
			EnvSchema.parse({ QUANTITY_DECIMALS: '   ' }).QUANTITY_DECIMALS,
		).toBe(3);
	});

	it('T1-15 rejects letters for QUANTITY_DECIMALS', () => {
		expect(EnvSchema.safeParse({ QUANTITY_DECIMALS: 'abc' }).success).toBe(
			false,
		);
	});

	it.each(['NaN', 'Infinity'])(
		'T1-16 rejects the fake number %s for QUANTITY_DECIMALS',
		(value) => {
			expect(EnvSchema.safeParse({ QUANTITY_DECIMALS: value }).success).toBe(
				false,
			);
		},
	);

	it('T1-17 turns ALLOW_INACTIVE_STOCKS on for "true"', () => {
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: 'true' }).ALLOW_INACTIVE_STOCKS,
		).toBe(true);
	});

	it.each(['0', 'no', 'off', 'n', 'disabled', 'FALSE', 'Off'])(
		'T1-18 reads %s as the switch off',
		(value) => {
			expect(
				EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: value }).ALLOW_INACTIVE_STOCKS,
			).toBe(false);
		},
	);

	it.each(['1', 'yes', 'on', 'y', 'enabled', 'TRUE', 'Yes'])(
		'T1-19 reads %s as the switch on',
		(value) => {
			expect(
				EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: value }).ALLOW_INACTIVE_STOCKS,
			).toBe(true);
		},
	);

	it('T1-20 treats a blank ALLOW_INACTIVE_STOCKS as the default true', () => {
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: '' }).ALLOW_INACTIVE_STOCKS,
		).toBe(true);
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: '   ' }).ALLOW_INACTIVE_STOCKS,
		).toBe(true);
	});

	it('T1-21 rejects an unknown switch word with invalid_value', () => {
		const result = EnvSchema.safeParse({ ALLOW_INACTIVE_STOCKS: 'maybe' });
		expect(result.success).toBe(false);
		if (!result.success) {
			const issue = result.error.issues.find(
				(i) =>
					i.path.length === 1 && i.path[0] === EnvKey.ALLOW_INACTIVE_STOCKS,
			);
			expect(issue).toBeDefined();
			expect(issue?.code).toBe('invalid_value');
		}
	});

	it('T1-22 keeps the given SQLITE_FILE path', () => {
		expect(
			EnvSchema.parse({ SQLITE_FILE: './custom.sqlite3' }).SQLITE_FILE,
		).toBe('./custom.sqlite3');
	});

	it('T1-23 trims whitespace around the SQLITE_FILE path', () => {
		expect(
			EnvSchema.parse({ SQLITE_FILE: '  ./custom.sqlite3  ' }).SQLITE_FILE,
		).toBe('./custom.sqlite3');
	});

	it('T1-24 treats a blank SQLITE_FILE as undefined', () => {
		expect(EnvSchema.parse({ SQLITE_FILE: '' }).SQLITE_FILE).toBeUndefined();
		expect(EnvSchema.parse({ SQLITE_FILE: '   ' }).SQLITE_FILE).toBeUndefined();
	});

	it('T1-29 treats an empty PG_URL as not given, still starts on sqlite', () => {
		const result = EnvSchema.safeParse({ PG_URL: '' });
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.PG_URL).toBeUndefined();
		}
	});

	it('T1-30 still rejects pg without a URL or credentials', () => {
		expect(EnvSchema.safeParse({ DB_CLIENT: 'pg' }).success).toBe(false);
	});

	it('T1-35 trims ALLOW_INACTIVE_STOCKS before parsing', () => {
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: ' false ' })
				.ALLOW_INACTIVE_STOCKS,
		).toBe(false);
		expect(
			EnvSchema.parse({ ALLOW_INACTIVE_STOCKS: ' TRUE ' })
				.ALLOW_INACTIVE_STOCKS,
		).toBe(true);
	});

	it('T1-36 reads "3.0" as the whole number 3, like PORT', () => {
		expect(
			EnvSchema.parse({ QUANTITY_DECIMALS: '3.0' }).QUANTITY_DECIMALS,
		).toBe(3);
	});

	it('T1-37 falls back to defaults when older keys are blank', () => {
		const parsed = EnvSchema.parse({
			NODE_ENV: '',
			PORT: '  ',
			DB_CLIENT: '',
			PGHOST: ' ',
			PGPORT: '',
		});
		expect(parsed.NODE_ENV).toBe('development');
		expect(parsed.PORT).toBe(3000);
		expect(parsed.DB_CLIENT).toBe('sqlite');
		expect(parsed.PGHOST).toBe('localhost');
		expect(parsed.PGPORT).toBe(5432);
	});

	it('T1-38 rejects pg with a blank PGUSER', () => {
		const result = EnvSchema.safeParse({
			DB_CLIENT: 'pg',
			PGUSER: '',
			PGPASSWORD: 'x',
			PGDATABASE: 'x',
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			const issue = result.error.issues.find(
				(i) => i.path.length === 1 && i.path[0] === EnvKey.PGUSER,
			);
			expect(issue).toBeDefined();
		}
	});

	it('T1-40 treats blank pg credentials as undefined on sqlite', () => {
		const result = EnvSchema.safeParse({
			PGUSER: '',
			PGPASSWORD: '  ',
			PGDATABASE: '',
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.PGUSER).toBeUndefined();
			expect(result.data.PGPASSWORD).toBeUndefined();
			expect(result.data.PGDATABASE).toBeUndefined();
		}
	});

	it('T1-41 rejects an array instead of an object', () => {
		expect(EnvSchema.safeParse([]).success).toBe(false);
	});
});

describe('EnvKey and the loaded env', () => {
	it('T1-10 spells the two new EnvKey members exactly', () => {
		expect(EnvKey.QUANTITY_DECIMALS).toBe('QUANTITY_DECIMALS');
		expect(EnvKey.ALLOW_INACTIVE_STOCKS).toBe('ALLOW_INACTIVE_STOCKS');
	});
});

describe('Vitest harness', () => {
	it('T1-31 runs in sqlite/test mode regardless of outer env', () => {
		expect(process.env.DB_CLIENT).toBe('sqlite');
		expect(process.env.NODE_ENV).toBe('test');
	});

	it('T1-32 aliases src entries to their src files, not npm packages', () => {
		// Assert against the real array vitest.config.ts wires into resolve.alias.
		expect(viteConfig.resolve?.alias).toBe(alias);
		const resolveSpecifier = (specifier: string): string | undefined => {
			const entry = alias.find((a) => a.find.test(specifier));
			if (!entry) {
				return undefined;
			}
			return specifier.replace(entry.find, entry.replacement);
		};
		// Src entries resolve to their real files (resolve() normalises the
		// separators the alias leaves mixed on Windows).
		expect(resolve(resolveSpecifier('env') ?? '')).toBe(resolve('src/env.ts'));
		expect(resolve(resolveSpecifier('types/enums/env') ?? '')).toBe(
			resolve('src/types/enums/env'),
		);
		// npm packages sharing a prefix are not rewritten.
		expect(resolveSpecifier('env-foo')).toBeUndefined();
		expect(resolveSpecifier('zod')).toBeUndefined();
	});
});

describe('Startup warning and validation', () => {
	const ORIGINAL_ENV = process.env;

	beforeEach(() => {
		vi.resetModules();
		process.env = { ...ORIGINAL_ENV };
	});

	afterEach(() => {
		process.env = ORIGINAL_ENV;
		vi.restoreAllMocks();
	});

	it('T1-25 warns about the new defaults, silent about SQLITE_FILE', async () => {
		process.env.NODE_ENV = 'test';
		process.env.PORT = '3000';
		process.env.DB_CLIENT = 'sqlite';
		process.env.PGHOST = 'localhost';
		process.env.PGPORT = '5432';
		delete process.env.QUANTITY_DECIMALS;
		delete process.env.ALLOW_INACTIVE_STOCKS;
		delete process.env.SQLITE_FILE;

		const warnings: string[] = [];
		const warnSpy = vi
			.spyOn(console, 'warn')
			.mockImplementation((value: unknown) => {
				warnings.push(String(value));
			});

		await import('env');

		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnings[0]).toMatch(
			/^\[env\] Using defaults for unset variables: /,
		);
		expect(warnings[0]).toContain('QUANTITY_DECIMALS=3');
		expect(warnings[0]).toContain('ALLOW_INACTIVE_STOCKS=true');
		expect(warnings[0]).not.toContain('SQLITE_FILE');
	});

	it('T1-26 warns when the new keys are blank, using their defaults', async () => {
		process.env.NODE_ENV = 'test';
		process.env.PORT = '3000';
		process.env.DB_CLIENT = 'sqlite';
		process.env.PGHOST = 'localhost';
		process.env.PGPORT = '5432';
		process.env.QUANTITY_DECIMALS = '';
		process.env.ALLOW_INACTIVE_STOCKS = '   ';
		delete process.env.SQLITE_FILE;

		const warnings: string[] = [];
		const warnSpy = vi
			.spyOn(console, 'warn')
			.mockImplementation((value: unknown) => {
				warnings.push(String(value));
			});

		const mod = await import('env');

		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnings[0]).toContain('QUANTITY_DECIMALS=3');
		expect(warnings[0]).toContain('ALLOW_INACTIVE_STOCKS=true');
		expect(mod.env.QUANTITY_DECIMALS).toBe(3);
		expect(mod.env.ALLOW_INACTIVE_STOCKS).toBe(true);
	});

	it('T1-27 stays silent when every default is set, SQLITE_FILE unset', async () => {
		process.env.NODE_ENV = 'test';
		process.env.PORT = '3000';
		process.env.DB_CLIENT = 'sqlite';
		process.env.PGHOST = 'localhost';
		process.env.PGPORT = '5432';
		process.env.QUANTITY_DECIMALS = '2';
		process.env.ALLOW_INACTIVE_STOCKS = 'false';
		delete process.env.SQLITE_FILE;

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

		const mod = await import('env');

		expect(warnSpy).not.toHaveBeenCalled();
		expect(mod.env.SQLITE_FILE).toBeUndefined();
	});

	it('T1-28 refuses to start on a broken setting and explains why', async () => {
		process.env.DB_CLIENT = 'sqlite';
		process.env.QUANTITY_DECIMALS = '9';

		await expect(import('env')).rejects.toThrow(
			/^Invalid environment configuration:[\s\S]*QUANTITY_DECIMALS/,
		);
	});

	it('T1-39 warns that a blank PORT used its default', async () => {
		process.env.NODE_ENV = 'test';
		process.env.DB_CLIENT = 'sqlite';
		process.env.PGHOST = 'localhost';
		process.env.PGPORT = '5432';
		process.env.QUANTITY_DECIMALS = '2';
		process.env.ALLOW_INACTIVE_STOCKS = 'false';
		process.env.PORT = '  ';

		const warnings: string[] = [];
		const warnSpy = vi
			.spyOn(console, 'warn')
			.mockImplementation((value: unknown) => {
				warnings.push(String(value));
			});

		const mod = await import('env');

		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnings[0]).toContain('PORT=3000');
		expect(mod.env.PORT).toBe(3000);
	});

	it('T1-11 exposes the new defaults on env when they are unset', async () => {
		delete process.env.QUANTITY_DECIMALS;
		delete process.env.ALLOW_INACTIVE_STOCKS;
		delete process.env.SQLITE_FILE;

		const mod = await import('env');

		expect(mod.env.QUANTITY_DECIMALS).toBe(3);
		expect(mod.env.ALLOW_INACTIVE_STOCKS).toBe(true);
		expect(mod.env.SQLITE_FILE).toBeUndefined();
	});
});
