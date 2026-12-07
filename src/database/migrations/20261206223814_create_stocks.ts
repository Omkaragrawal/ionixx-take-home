import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('stocks', (table) => {
		table.increments('id').primary();
		table.text('company_name').notNullable();
		table.string('ticker', 20).notNullable();
		table.decimal('price', null).notNullable();
		table
			.timestamp('created_at', { useTz: true })
			.notNullable()
			.defaultTo(knex.fn.now());
		table
			.timestamp('updated_at', { useTz: true })
			.notNullable()
			.defaultTo(knex.fn.now());
		table.timestamp('last_ticker_at', { useTz: true }).nullable();
		table.boolean('is_active').notNullable().defaultTo(true);
		table.string('nse_symbol', 50).nullable();
		table.string('bse_symbol', 50).nullable();
		table.string('instrument_id', 50).nullable();
		table.string('fincode', 50).nullable();
		table.string('isin', 50).nullable();
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('stocks');
}
