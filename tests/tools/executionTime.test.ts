import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { getExecutionWindow } from 'tools/executionTime';
import { MARKET_CLOSE, MARKET_OPEN, MARKET_ZONE } from 'types/constants/market';

const utc = (iso: string): DateTime => DateTime.fromISO(iso, { zone: 'utc' });

const expectWindow = (
	now: DateTime,
	marketOpen: boolean,
	executeAt: string,
): void => {
	const actual = getExecutionWindow(now);
	expect(actual.marketOpen).toBe(marketOpen);
	expect(actual.executeAt.toISO()).toBe(executeAt);
	expect(actual.executeAt.zoneName).toBe('UTC');
};

describe('getExecutionWindow', () => {
	it('T11-08 opens at Monday 10:00 ET', () => {
		expectWindow(
			utc('2026-12-07T15:00:00.000Z'),
			true,
			'2026-12-07T15:00:00.000Z',
		);
	});

	it('T11-09 includes the exact open', () => {
		expectWindow(
			utc('2026-12-07T14:30:00.000Z'),
			true,
			'2026-12-07T14:30:00.000Z',
		);
	});

	it('T11-10 waits one millisecond for the open', () => {
		expectWindow(
			utc('2026-12-07T14:29:59.999Z'),
			false,
			'2026-12-07T14:30:00.000Z',
		);
	});

	it('T11-11 excludes the exact close', () => {
		expectWindow(
			utc('2026-12-07T21:00:00.000Z'),
			false,
			'2026-12-08T14:30:00.000Z',
		);
	});

	it('T11-12 skips the weekend after Friday close', () => {
		expectWindow(
			utc('2026-12-11T21:00:00.000Z'),
			false,
			'2026-12-14T14:30:00.000Z',
		);
	});

	it('T11-13 waits until Monday from Saturday noon', () => {
		expectWindow(
			utc('2026-12-12T17:00:00.000Z'),
			false,
			'2026-12-14T14:30:00.000Z',
		);
	});

	it('T11-14 skips Christmas and the weekend', () => {
		expectWindow(
			utc('2026-12-25T15:00:00.000Z'),
			false,
			'2026-12-28T14:30:00.000Z',
		);
	});

	it('T11-15 skips Christmas from Thursday close', () => {
		expectWindow(
			utc('2026-12-24T21:00:00.000Z'),
			false,
			'2026-12-28T14:30:00.000Z',
		);
	});

	it('T11-16 keeps Monday open across spring DST', () => {
		expectWindow(
			utc('2026-03-06T21:00:00.000Z'),
			false,
			'2026-03-09T13:30:00.000Z',
		);
	});

	it('T11-17 skips Good Friday', () => {
		expectWindow(
			utc('2026-04-03T14:00:00.000Z'),
			false,
			'2026-04-06T13:30:00.000Z',
		);
	});

	it('T11-18 skips observed Independence Day', () => {
		expectWindow(
			utc('2026-07-03T14:00:00.000Z'),
			false,
			'2026-07-06T13:30:00.000Z',
		);
	});

	it('T11-19 skips New Year across the year boundary', () => {
		expectWindow(
			utc('2026-12-31T21:00:00.000Z'),
			false,
			'2027-01-04T14:30:00.000Z',
		);
	});

	it('T11-20 opens before a Saturday New Year', () => {
		expectWindow(
			utc('2027-12-31T15:00:00.000Z'),
			true,
			'2027-12-31T15:00:00.000Z',
		);
	});

	it('T11-21 opens on the day after Thanksgiving', () => {
		expectWindow(
			utc('2026-11-27T14:30:00.000Z'),
			true,
			'2026-11-27T14:30:00.000Z',
		);
	});

	it('T11-22 reads the same instant in another zone', () => {
		expectWindow(
			utc('2026-12-07T15:00:00.000Z').setZone('Asia/Kolkata'),
			true,
			'2026-12-07T15:00:00.000Z',
		);
	});

	it('T11-31 includes the last millisecond before close', () => {
		expectWindow(
			utc('2026-12-07T20:59:59.999Z'),
			true,
			'2026-12-07T20:59:59.999Z',
		);
	});

	it('T11-32 keeps the exact input milliseconds', () => {
		const now = utc('2026-12-07T15:12:34.567Z');
		expectWindow(now, true, '2026-12-07T15:12:34.567Z');
		expect(getExecutionWindow(now).executeAt.toMillis()).toBe(now.toMillis());
	});

	it('T11-33 reads Sunday night from a Monday UTC date', () => {
		expectWindow(
			utc('2026-12-07T04:30:00.000Z'),
			false,
			'2026-12-07T14:30:00.000Z',
		);
	});

	it('T11-34 waits from the last millisecond of Sunday', () => {
		expectWindow(
			utc('2026-12-14T04:59:59.999Z'),
			false,
			'2026-12-14T14:30:00.000Z',
		);
	});

	it('T11-35 skips Christmas before the usual open', () => {
		expectWindow(
			utc('2026-12-25T12:00:00.000Z'),
			false,
			'2026-12-28T14:30:00.000Z',
		);
	});

	it('T11-36 keeps Monday open across autumn DST', () => {
		expectWindow(
			utc('2026-10-30T20:00:00.000Z'),
			false,
			'2026-11-02T14:30:00.000Z',
		);
	});

	it('T11-37 skips observed Monday Independence Day', () => {
		expectWindow(
			utc('2027-07-02T20:00:00.000Z'),
			false,
			'2027-07-06T13:30:00.000Z',
		);
	});

	it('T11-38 opens on Monday after Saturday New Year', () => {
		expectWindow(
			utc('2027-12-31T21:00:00.000Z'),
			false,
			'2028-01-03T14:30:00.000Z',
		);
	});

	it('T11-39 skips observed Monday New Year', () => {
		expectWindow(
			utc('2022-12-30T21:00:00.000Z'),
			false,
			'2023-01-03T14:30:00.000Z',
		);
	});

	it('T11-40 uses the summer open and close boundaries', () => {
		expectWindow(
			utc('2026-07-06T13:30:00.000Z'),
			true,
			'2026-07-06T13:30:00.000Z',
		);
		expectWindow(
			utc('2026-07-06T20:00:00.000Z'),
			false,
			'2026-07-07T13:30:00.000Z',
		);
	});

	it('T11-41 returns UTC for a closed New York input', () => {
		expectWindow(
			DateTime.fromISO('2026-12-07T16:30:00.000-05:00', { setZone: true }),
			false,
			'2026-12-08T14:30:00.000Z',
		);
	});

	it('T11-43 declares the New York zone and regular session', () => {
		expect(MARKET_ZONE).toBe('America/New_York');
		expect(MARKET_OPEN).toEqual({
			hour: 9,
			minute: 30,
			second: 0,
			millisecond: 0,
		});
		expect(MARKET_CLOSE).toEqual({
			hour: 16,
			minute: 0,
			second: 0,
			millisecond: 0,
		});
	});

	it('T11-51 rejects an invalid execution clock', () => {
		const action = (): ReturnType<typeof getExecutionWindow> =>
			getExecutionWindow(DateTime.invalid('test'));
		expect(action).toThrow(AppError);
		expect(action).toThrow(
			expect.objectContaining({
				errorCode: ErrorCodes.INVALID_MARKET_DATE,
				status: 500,
				code: 'OS-0000-0000-0000-008',
				detail: 'Invalid DateTime',
			}),
		);
	});
});
