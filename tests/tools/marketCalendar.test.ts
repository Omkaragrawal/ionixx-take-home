import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { getMarketHolidays, isTradingDay } from 'tools/marketCalendar';

const expectInvalidMarketDate = (
	action: () => unknown,
	detail: string,
): void => {
	expect(action).toThrow(AppError);
	expect(action).toThrow(
		expect.objectContaining({
			errorCode: ErrorCodes.INVALID_MARKET_DATE,
			status: 500,
			code: 'OS-0000-0000-0000-008',
			detail,
		}),
	);
};

describe('NYSE market calendar', () => {
	it('T11-01 lists the observed 2026 holidays', () => {
		expect(getMarketHolidays(2026)).toEqual([
			'2026-01-01',
			'2026-01-19',
			'2026-02-16',
			'2026-04-03',
			'2026-05-25',
			'2026-06-19',
			'2026-07-03',
			'2026-09-07',
			'2026-11-26',
			'2026-12-25',
		]);
	});

	it('T11-02 lists the observed 2027 holidays', () => {
		expect(getMarketHolidays(2027)).toEqual([
			'2027-01-01',
			'2027-01-18',
			'2027-02-15',
			'2027-03-26',
			'2027-05-31',
			'2027-06-18',
			'2027-07-05',
			'2027-09-06',
			'2027-11-25',
			'2027-12-24',
		]);
	});

	it('T11-03 lists the observed 2028 holidays', () => {
		expect(getMarketHolidays(2028)).toEqual([
			'2028-01-17',
			'2028-02-21',
			'2028-04-14',
			'2028-05-29',
			'2028-06-19',
			'2028-07-04',
			'2028-09-04',
			'2028-11-23',
			'2028-12-25',
		]);
	});

	it('T11-26 lists the observed 2023 holidays', () => {
		expect(getMarketHolidays(2023)).toEqual([
			'2023-01-02',
			'2023-01-16',
			'2023-02-20',
			'2023-04-07',
			'2023-05-29',
			'2023-06-19',
			'2023-07-04',
			'2023-09-04',
			'2023-11-23',
			'2023-12-25',
		]);
	});

	it('T11-27 lists the observed 2022 holidays', () => {
		expect(getMarketHolidays(2022)).toEqual([
			'2022-01-17',
			'2022-02-21',
			'2022-04-15',
			'2022-05-30',
			'2022-06-20',
			'2022-07-04',
			'2022-09-05',
			'2022-11-24',
			'2022-12-26',
		]);
	});

	it('T11-04 closes on Good Friday', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2026-04-03', { zone: 'America/New_York' }),
			),
		).toBe(false);
	});

	it('T11-05 closes on Saturday', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2026-12-26', { zone: 'America/New_York' }),
			),
		).toBe(false);
	});

	it('T11-06 opens on the Thursday before Good Friday', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2026-04-02', { zone: 'America/New_York' }),
			),
		).toBe(true);
	});

	it('T11-07 opens on Friday before Saturday New Year', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2027-12-31', { zone: 'America/New_York' }),
			),
		).toBe(true);
	});

	it('T11-28 closes on the Monday observing July 4', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2027-07-05', { zone: 'America/New_York' }),
			),
		).toBe(false);
	});

	it('T11-29 reads the last instant before Good Friday in New York', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2026-04-03T03:59:59.999Z', { zone: 'utc' }),
			),
		).toBe(true);
	});

	it('T11-30 closes at New York midnight on Good Friday', () => {
		expect(
			isTradingDay(
				DateTime.fromISO('2026-04-03T04:00:00.000Z', { zone: 'utc' }),
			),
		).toBe(false);
	});

	it('T11-45 rejects a year before the supported range', () => {
		expectInvalidMarketDate(
			() => getMarketHolidays(1582),
			'Invalid year: 1582',
		);
	});

	it('T11-46 rejects a year after the supported range', () => {
		expectInvalidMarketDate(
			() => getMarketHolidays(10000),
			'Invalid year: 10000',
		);
	});

	it('T11-47 rejects a fractional year', () => {
		expectInvalidMarketDate(
			() => getMarketHolidays(2026.5),
			'Invalid year: 2026.5',
		);
	});

	it('T11-48 rejects NaN and infinity', () => {
		expectInvalidMarketDate(
			() => getMarketHolidays(Number.NaN),
			'Invalid year: NaN',
		);
		expectInvalidMarketDate(
			() => getMarketHolidays(Number.POSITIVE_INFINITY),
			'Invalid year: Infinity',
		);
	});

	it('T11-49 lists holidays for both supported year boundaries', () => {
		expect(getMarketHolidays(1583)).toEqual([
			'1583-01-17',
			'1583-02-21',
			'1583-04-08',
			'1583-05-30',
			'1583-06-20',
			'1583-07-04',
			'1583-09-05',
			'1583-11-24',
			'1583-12-26',
		]);
		expect(getMarketHolidays(9999)).toEqual([
			'9999-01-01',
			'9999-01-18',
			'9999-02-15',
			'9999-03-26',
			'9999-05-31',
			'9999-06-18',
			'9999-07-05',
			'9999-09-06',
			'9999-11-25',
			'9999-12-24',
		]);
	});

	it('T11-50 rejects an invalid trading-day input', () => {
		expectInvalidMarketDate(
			() => isTradingDay(DateTime.invalid('test')),
			'Invalid DateTime',
		);
	});

	it('T11-52 declares the invalid market date error', () => {
		expect(ErrorCodes.INVALID_MARKET_DATE).toEqual({
			code: '008',
			title: 'Internal Server Error',
			status: 500,
		});
	});

	it('T11-53 lists 2029 holidays when the first weekday matches', () => {
		expect(getMarketHolidays(2029)).toEqual([
			'2029-01-01',
			'2029-01-15',
			'2029-02-19',
			'2029-03-30',
			'2029-05-28',
			'2029-06-19',
			'2029-07-04',
			'2029-09-03',
			'2029-11-22',
			'2029-12-25',
		]);
	});
});
