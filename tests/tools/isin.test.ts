import { describe, expect, it } from 'vitest';

import { isValidIsin } from 'tools/isin';
import { ISIN_PATTERN } from 'types/constants/order';

describe('isValidIsin', () => {
	it('T12-01 accepts the Apple ISIN', () => {
		expect(isValidIsin('US0378331005')).toBe(true);
	});

	it('T12-02 accepts the other six fixture ISINs', () => {
		for (const isin of [
			'US88160R1014',
			'US5949181045',
			'US02079K3059',
			'US0231351067',
			'INE002A01018',
			'INE009A01021',
		]) {
			expect(isValidIsin(isin), isin).toBe(true);
		}
	});

	it('T12-03 rejects a changed check digit', () => {
		expect(isValidIsin('US0378331006')).toBe(false);
	});

	it('T12-04 rejects an 11-character ISIN', () => {
		expect(isValidIsin('US037833100')).toBe(false);
	});

	it('T12-05 rejects lowercase input without normalizing it', () => {
		expect(isValidIsin('us0378331005')).toBe(false);
	});

	it('T12-06 rejects script-like input', () => {
		expect(isValidIsin('<SCRIPT>ALER')).toBe(false);
	});

	it('T12-07 rejects a zero replaced with O in the identifier', () => {
		expect(isValidIsin('US03783310O5')).toBe(false);
	});

	it('T12-16 accepts a zero check digit and a ZZ prefix', () => {
		expect(isValidIsin('DE0007164600')).toBe(true);
		expect(isValidIsin('ZZ0000000008')).toBe(true);
	});

	it('T12-17 rejects digits in the prefix and a letter as the check digit', () => {
		for (const isin of ['1S0378331005', 'U10378331005', 'US037833100A']) {
			expect(isValidIsin(isin), isin).toBe(false);
		}
	});

	it('T12-18 rejects empty, overlong, and whitespace-padded input', () => {
		for (const isin of [
			'',
			'US03783310051',
			' US0378331005 ',
			'US 378331005',
		]) {
			expect(isValidIsin(isin), isin).toBe(false);
		}
	});

	it('T12-19 rejects transposed final digits', () => {
		expect(isValidIsin('US0378331050')).toBe(false);
	});
});

it('T12-34 exports the ISIN pattern without flags', () => {
	expect(ISIN_PATTERN.source).toBe('^[A-Z]{2}[A-Z0-9]{9}[0-9]$');
	expect(ISIN_PATTERN.flags).toBe('');
});
