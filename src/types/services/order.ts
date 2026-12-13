import type { Side } from 'types/schemas/order';

// One stock's line in an order response. Every money/weight value is a string so
// the exact decimal is preserved over the wire.
export type OrderLineResponse = {
	isin: string;
	symbol: string;
	weight: string;
	price: string;
	targetAmount: string;
	amount: string;
	quantity: string;
};

// A full order response. Numbers are strings; timestamps are UTC ISO-8601
// (the Date.toJSON() form).
export type OrderResponse = {
	orderId: string;
	userId: string;
	side: Side;
	amount: string;
	uninvestedRemainder: string;
	quantityPrecision: number;
	executeAt: string;
	marketOpen: boolean;
	createdAt: string;
	lines: OrderLineResponse[];
};

// Operator settings the controller reads from env and passes in, so the service
// never imports env.ts.
export type OrderSettings = {
	quantityDecimals: number;
	allowInactiveStocks: boolean;
};
