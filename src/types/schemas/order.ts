import type { BigNumber } from 'bignumber.js';

export type Side = 'BUY' | 'SELL';

export type PortfolioItem = {
	isin: string;
	weight: BigNumber;
	price?: BigNumber;
};

export type CreateOrderBody = {
	side: Side;
	amount: BigNumber;
	portfolio: PortfolioItem[];
};
