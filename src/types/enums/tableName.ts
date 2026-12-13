// Lowercase on purpose: Postgres treats "ORDER_LINES" and "order_lines" as different tables.
// Enum: import from app code only, never config, migrations or seeds.
export enum TableName {
	STOCKS = 'stocks',
	ORDERS = 'orders',
	ORDER_LINES = 'order_lines',
}
