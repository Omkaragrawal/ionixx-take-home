import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('order_lines', (table) => {
		table.increments('id').primary();
		table.bigInteger('order_id').notNullable().index();
		table.string('user_id', 10).notNullable();
		table.integer('stock_id').notNullable().references('id').inTable('stocks');
		table.string('side', 10).notNullable();
		table.decimal('order_amount', 15, 2).notNullable();
		table.integer('quantity_precision').notNullable();
		table.decimal('weight', 7, 4).notNullable();
		table.decimal('price', 17, 4).notNullable();
		table.decimal('target_amount', 21, 8).notNullable();
		table.decimal('quantity', 22, 8).notNullable();
		table.decimal('amount', 26, 12).notNullable();
		table.timestamp('execute_at', { useTz: true }).notNullable();
		table.timestamp('created_at', { useTz: true }).notNullable();

		table.index(['user_id', 'created_at']);
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('order_lines');
}
