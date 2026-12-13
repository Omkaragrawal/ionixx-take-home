import type { Knex } from 'knex';

export async function seed(knex: Knex): Promise<void> {
	// Idempotent reference data. Price uses the column default (100), and an
	// existing isin is left untouched, so re-running never duplicates or resets.
	await knex('stocks')
		.insert([
			{
				id: BigInt(1),
				company_name: 'Apple Inc.',
				ticker: 'AAPL',
				is_active: true,
				nse_symbol: 'AAPL',
				bse_symbol: 'AAPL',
				isin: 'US0378331005',
			},
			{
				id: BigInt(2),
				company_name: 'Tesla, Inc.',
				ticker: 'TSLA',
				is_active: true,
				nse_symbol: 'TSLA',
				bse_symbol: 'TSLA',
				isin: 'US88160R1014',
			},
		])
		.onConflict('isin')
		.ignore();
}
