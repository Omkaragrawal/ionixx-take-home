import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('stocks', (table) => {
		table.bigInteger('id').notNullable().primary();
		table.text('company_name').notNullable();
		table.string('ticker', 50).notNullable().index();
		table.decimal('price', 17, 4).notNullable().defaultTo(100);
		table.timestamps(true, true);
		table
			.timestamp('last_ticker_at', { useTz: true })
			.notNullable()
			.defaultTo(knex.fn.now());
		table.boolean('is_active').notNullable().defaultTo(true);
		table.string('nse_symbol', 50).nullable();
		table.string('bse_symbol', 50).nullable();
		table.string('instrument_id', 50).nullable();
		table
			.string('fincode', 50)
			.nullable()
			.index(undefined, { predicate: knex.whereNotNull('fincode') });
		table.string('isin', 50).notNullable().unique();
		table.string('created_by_user_id', 10).nullable();
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('stocks');
}
