import type { Side } from 'types/schemas/order';

// Row shape of the `order_lines` table (see the create_order_lines migration).
// Timestamps vary by driver: pg returns Date, better-sqlite3 returns epoch
// milliseconds, and a string is possible. order_id is a bigint end to end; the
// remaining numerics read back as numbers.
export type OrderLine = {
	id: number;
	order_id: bigint;
	user_id: string;
	stock_id: number;
	side: Side;
	order_amount: number;
	quantity_precision: number;
	weight: number;
	price: number;
	target_amount: number;
	quantity: number;
	amount: number;
	execute_at: Date | number | string;
	created_at: Date | number | string;
};

// Insert shape: id is auto-assigned. Decimal fields are written as BigNumber
// strings, order_id as a bigint, and both timestamps as Date objects.
export type OrderLineInsert = {
	order_id: bigint;
	user_id: string;
	stock_id: number;
	side: Side;
	order_amount: string;
	quantity_precision: number;
	weight: string;
	price: string;
	target_amount: string;
	quantity: string;
	amount: string;
	execute_at: Date;
	created_at: Date;
};
