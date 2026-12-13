import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('orders', (table) => {
		table.bigInteger('id').notNullable().primary();
		// Plain text: there is no users table, so no foreign key.
		table.string('user_id', 10).notNullable();
		// Allowed values (BUY/SELL) are enforced in code, not the database.
		table.string('side', 10).notNullable();
		table.decimal('amount', 15, 2).notNullable();
		table.integer('quantity_precision').notNullable();
		table.timestamp('execute_at', { useTz: true }).notNullable();
		// created_at + updated_at: timestamptz, not null, default now.
		table.timestamps(true, true);

		table.index(['user_id', 'created_at']);
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('orders');
}
