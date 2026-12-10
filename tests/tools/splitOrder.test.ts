import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { splitOrder } from 'tools/splitOrder';

const bn = (value: string): BigNumber => new BigNumber(value);
const line = (
	isin: string,
	weight: string,
	price: string,
): { isin: string; weight: BigNumber; price: BigNumber } => ({
	isin,
	weight: bn(weight),
	price: bn(price),
});

// The five Plan split cases, reused by the overspend check (T4-06).
const planCases = {
	'T4-01': {
		amount: '100',
		lines: [line('A', '60', '100'), line('B', '40', '100')],
		decimals: 3,
	},
	'T4-02': {
		amount: '100',
		lines: [
			line('A', '33.3333', '7'),
			line('B', '33.3333', '7'),
			line('C', '33.3334', '7'),
		],
		decimals: 3,
	},
	'T4-03': {
		amount: '1',
		lines: [line('A', '99', '100'), line('B', '1', '100')],
		decimals: 3,
	},
	'T4-04': { amount: '1000', lines: [line('A', '100', '300')], decimals: 0 },
	'T4-05': { amount: '100', lines: [line('A', '100', '3')], decimals: 8 },
};

describe('splitOrder', () => {
	it('T4-01: splits 100 across 60/40 at price 100 with zero remainder', () => {
		const result = splitOrder(
			bn('100'),
			[line('A', '60', '100'), line('B', '40', '100')],
			3,
		);
		expect(result.lines[0].targetAmount.toString()).toBe('60');
		expect(result.lines[0].quantity.toString()).toBe('0.6');
		expect(result.lines[0].amount.toString()).toBe('60');
		expect(result.lines[1].targetAmount.toString()).toBe('40');
		expect(result.lines[1].quantity.toString()).toBe('0.4');
		expect(result.lines[1].amount.toString()).toBe('40');
		expect(result.uninvestedRemainder.toString()).toBe('0');
	});

	it('T4-02: splits 100 across thirds at price 7, rounds down to 3dp', () => {
		const result = splitOrder(
			bn('100'),
			[
				line('A', '33.3333', '7'),
				line('B', '33.3333', '7'),
				line('C', '33.3334', '7'),
			],
			3,
		);
		expect(result.lines).toHaveLength(3);
		for (const resultLine of result.lines) {
			expect(resultLine.quantity.toString()).toBe('4.761');
			expect(resultLine.amount.toString()).toBe('33.327');
		}
		expect(result.uninvestedRemainder.toString()).toBe('0.019');
	});

	it('T4-03: keeps a line that rounds to zero shares', () => {
		const result = splitOrder(
			bn('1'),
			[line('A', '99', '100'), line('B', '1', '100')],
			3,
		);
		expect(result.lines.length).toBe(2);
		expect(result.lines[0].quantity.toString()).toBe('0.009');
		expect(result.lines[0].amount.toString()).toBe('0.9');
		expect(result.lines[1].quantity.toString()).toBe('0');
		expect(result.lines[1].amount.toString()).toBe('0');
		expect(result.uninvestedRemainder.toString()).toBe('0.1');
	});

	it('T4-04: buys whole shares only when quantityDecimals is 0', () => {
		const result = splitOrder(bn('1000'), [line('A', '100', '300')], 0);
		expect(result.lines[0].quantity.toString()).toBe('3');
		expect(result.lines[0].amount.toString()).toBe('900');
		expect(result.uninvestedRemainder.toString()).toBe('100');
	});

	it('T4-05: keeps 8 decimal places and the tiny remainder', () => {
		const result = splitOrder(bn('100'), [line('A', '100', '3')], 8);
		expect(result.lines[0].quantity.toString()).toBe('33.33333333');
		expect(result.lines[0].amount.toString()).toBe('99.99999999');
		expect(result.uninvestedRemainder.toString()).toBe('0.00000001');
	});

	it('T4-06: never spends more than the order amount in any Plan case', () => {
		for (const testCase of Object.values(planCases)) {
			const result = splitOrder(
				bn(testCase.amount),
				testCase.lines,
				testCase.decimals,
			);
			const spent = result.lines.reduce(
				(sum, resultLine) => sum.plus(resultLine.amount),
				new BigNumber(0),
			);
			expect(spent.lte(bn(testCase.amount))).toBe(true);
		}
	});

	it('T4-32: splits 1000 across an uneven and a clean divide, exact change', () => {
		const result = splitOrder(
			bn('1000'),
			[line('A', '70', '33.35'), line('B', '30', '12.5')],
			3,
		);
		expect(result.lines[0].isin).toBe('A');
		expect(result.lines[0].targetAmount.toString()).toBe('700');
		expect(result.lines[0].quantity.toString()).toBe('20.989');
		expect(result.lines[0].amount.toString()).toBe('699.98315');
		expect(result.lines[1].isin).toBe('B');
		expect(result.lines[1].targetAmount.toString()).toBe('300');
		expect(result.lines[1].quantity.toString()).toBe('24');
		expect(result.lines[1].amount.toString()).toBe('300');
		expect(result.uninvestedRemainder.toString()).toBe('0.01685');
	});

	it('T4-33: rounds shares down, never to nearest', () => {
		const result = splitOrder(bn('100'), [line('A', '100', '0.15')], 3);
		expect(result.lines[0].quantity.toString()).toBe('666.666');
		expect(result.lines[0].amount.toString()).toBe('99.9999');
		expect(result.uninvestedRemainder.toString()).toBe('0.0001');
	});

	it('T4-34: returns every line at zero when all round down to zero', () => {
		const result = splitOrder(
			bn('0.01'),
			[line('A', '50', '100'), line('B', '50', '100')],
			3,
		);
		expect(result.lines.length).toBe(2);
		for (const resultLine of result.lines) {
			expect(resultLine.targetAmount.toString()).toBe('0.005');
			expect(resultLine.quantity.toString()).toBe('0');
			expect(resultLine.amount.toString()).toBe('0');
		}
		expect(result.uninvestedRemainder.toString()).toBe('0.01');
	});

	it('T4-35: splits the one-trillion maximum by a 15-cent price', () => {
		const result = splitOrder(
			bn('1000000000000'),
			[line('A', '100', '0.15')],
			0,
		);
		expect(result.lines[0].targetAmount.toString()).toBe('1000000000000');
		expect(result.lines[0].quantity.toString()).toBe('6666666666666');
		expect(result.lines[0].amount.toString()).toBe('999999999999.9');
		expect(result.uninvestedRemainder.toString()).toBe('0.1');
	});

	it('T4-63: rounds a hair-too-small share down to zero at a giant price', () => {
		const result = splitOrder(
			bn('1000000000000'),
			[line('A', '100', '100000000000000000000.05')],
			8,
		);
		expect(result.lines[0].quantity.toString()).toBe('0');
		expect(result.lines[0].amount.toString()).toBe('0');
		expect(result.uninvestedRemainder.toString()).toBe('1000000000000');
	});
});
