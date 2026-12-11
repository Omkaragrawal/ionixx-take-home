import type { Side } from 'types/schemas/order';

// An order_lines row. Timestamps differ by driver (pg: Date, SQLite: epoch ms).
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

// An order_lines row joined with its stock's isin and ticker.
export type StoredOrderLine = OrderLine & { isin: string; ticker: string };

// Insert shape: decimals as strings, order_id as bigint, timestamps as Date.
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
