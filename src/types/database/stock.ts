// Row shape of the `stocks` table (see the create_stocks migration).
// Types follow the Postgres runtime representation; better-sqlite3 returns the
// timestamps as strings and is_active as 0 | 1 — narrow at the edges if needed.
export type Stock = {
	id: number;
	company_name: string;
	ticker: string;
	price: number;
	created_at: Date;
	updated_at: Date;
	last_ticker_at: Date | null;
	is_active: boolean;
	nse_symbol: string | null;
	bse_symbol: string | null;
	instrument_id: string | null;
	fincode: string | null;
	isin: string | null;
};

// Insert shape: id (serial) and the auto-defaulted timestamps are excluded.
// company_name, ticker and price are required; the rest are optional.
export type StockInsert = Pick<Stock, 'company_name' | 'ticker' | 'price'> &
	Partial<
		Omit<
			Stock,
			'id' | 'created_at' | 'updated_at' | 'company_name' | 'ticker' | 'price'
		>
	>;

// Update shape: every column optional; id and created_at are immutable.
export type StockUpdate = Partial<Omit<Stock, 'id' | 'created_at'>>;
