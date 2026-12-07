import type { Knex } from 'knex';

export async function seed(knex: Knex): Promise<void> {
	await knex('stocks').del();
	await knex('stocks').insert([
		{
			company_name: 'Apple Inc.',
			ticker: 'AAPL',
			price: 100,
			is_active: true,
			nse_symbol: 'AAPL',
			bse_symbol: 'AAPL',
			isin: 'US0378331005',
			last_ticker_at: new Date(),
		},
		{
			company_name: 'Tesla, Inc.',
			ticker: 'TSLA',
			price: 100,
			is_active: true,
			nse_symbol: 'TSLA',
			bse_symbol: 'TSLA',
			isin: 'US88160R1014',
			last_ticker_at: new Date(),
		},
	]);
}
