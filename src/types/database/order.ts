import type { Side } from 'types/schemas/order';

// An orders row. Timestamps differ by driver (pg: Date, SQLite: epoch ms).
export type Order = {
	id: bigint;
	user_id: string;
	side: Side;
	amount: number;
	quantity_precision: number;
	execute_at: Date | number | string;
	created_at: Date | number | string;
	updated_at: Date | number | string;
};

// Insert shape: id as bigint, amount as a string, timestamps as Date. created_at is
// set explicitly (Task 8 uses it for marketOpen); updated_at defaults to now.
export type OrderInsert = {
	id: bigint;
	user_id: string;
	side: Side;
	amount: string;
	quantity_precision: number;
	execute_at: Date;
	created_at?: Date;
	updated_at?: Date;
};
