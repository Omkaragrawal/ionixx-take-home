export type Stock = {
	id: bigint;
	company_name: string;
	ticker: string;
	price: number;
	created_at: Date | number | string;
	updated_at: Date | number | string;
	last_ticker_at: Date | number | string;
	is_active: boolean | number;
	nse_symbol: string | null;
	bse_symbol: string | null;
	instrument_id: string | null;
	fincode: string | null;
	isin: string;
	created_by_user_id: string | null;
};

export type StockInsert = Pick<Stock, 'company_name' | 'ticker' | 'isin'> &
	Partial<
		Omit<
			Stock,
			'id' | 'created_at' | 'updated_at' | 'company_name' | 'ticker' | 'isin'
		>
	> & { id: bigint; last_ticker_at?: Date };

export type StockUpdate = Partial<Omit<Stock, 'id' | 'created_at'>> & {
	updated_at?: Date;
	last_ticker_at?: Date;
};
