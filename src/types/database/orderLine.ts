// An order_lines row. Per-stock data only; order-level fields live on orders.
export type OrderLine = {
	id: bigint;
	order_id: bigint;
	user_id: string;
	stock_id: bigint;
	weight: number;
	price: number;
	target_amount: number;
	quantity: number;
	amount: number;
	created_at: Date | number | string;
	updated_at: Date | number | string;
};

// An order_lines row joined with its stock's isin and ticker.
export type StoredOrderLine = OrderLine & { isin: string; ticker: string };

// Insert shape: id and foreign keys as bigint, decimals as strings. The audit
// timestamps default to now, so they are optional on write.
export type OrderLineInsert = {
	id: bigint;
	order_id: bigint;
	user_id: string;
	stock_id: bigint;
	weight: string;
	price: string;
	target_amount: string;
	quantity: string;
	amount: string;
	created_at?: Date;
	updated_at?: Date;
};
