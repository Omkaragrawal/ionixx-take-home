import { BigNumber } from 'bignumber.js';

import { WEIGHT_SUM } from 'types/constants/order';
import type {
	SplitLine,
	SplitLineInput,
	SplitResult,
} from 'types/tools/splitOrder';

// Render every decimal in plain notation (e.g. '0.00000001', never '1e-8') so
// the money and quantity strings we return are always literal. This is a global
// setting on the shared BigNumber constructor.
BigNumber.config({ EXPONENTIAL_AT: 1e9 });

// Splits an order amount across portfolio lines by weight. Inputs are already
// schema-validated (positive, finite BigNumbers), so there are no guards here.
// Quantities round DOWN to quantityDecimals, so the order never overspends; the
// leftover is reported as uninvestedRemainder.
export const splitOrder = (
	amount: BigNumber,
	lines: SplitLineInput[],
	quantityDecimals: number,
): SplitResult => {
	const splitLines = lines.map((line): SplitLine => {
		const targetAmount = amount.times(line.weight).div(WEIGHT_SUM);
		// Integer division truncates exactly; div().decimalPlaces() would first
		// round the quotient half-up at BigNumber's default 20 dp and overspend.
		const quantity = targetAmount
			.shiftedBy(quantityDecimals)
			.idiv(line.price)
			.shiftedBy(-quantityDecimals);
		return {
			...line,
			targetAmount,
			quantity,
			amount: quantity.times(line.price),
		};
	});

	const spent = splitLines.reduce(
		(sum, line) => sum.plus(line.amount),
		new BigNumber(0),
	);

	return { lines: splitLines, uninvestedRemainder: amount.minus(spent) };
};
