import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('order_lines', (table) => {
		table.bigInteger('id').notNullable().primary();
		table
			.bigInteger('order_id')
			.notNullable()
			.references('id')
			.inTable('orders');
		table.string('user_id', 10).notNullable();
		table
			.bigInteger('stock_id')
			.notNullable()
			.references('id')
			.inTable('stocks');
		table.decimal('weight', 7, 4).notNullable();
		table.decimal('price', 17, 4).notNullable();
		table.decimal('target_amount', 21, 8).notNullable();
		table.decimal('quantity', 22, 8).notNullable();
		table.decimal('amount', 26, 12).notNullable();
		table.timestamps(true, true);

		table.index(['order_id']);
		table.index(['user_id']);
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('order_lines');
}
