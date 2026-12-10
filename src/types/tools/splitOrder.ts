import type { BigNumber } from 'bignumber.js';

export type SplitLineInput = {
	isin: string;
	weight: BigNumber;
	price: BigNumber;
};

export type SplitLine = SplitLineInput & {
	targetAmount: BigNumber;
	quantity: BigNumber;
	amount: BigNumber;
};

export type SplitResult = {
	lines: SplitLine[];
	uninvestedRemainder: BigNumber;
};
