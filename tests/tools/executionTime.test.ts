import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';

import { getExecutionWindow } from 'tools/executionTime';

describe('getExecutionWindow', () => {
	it('T3-01 Monday 10:00 IST is open now', () => {
		const now = DateTime.fromISO('2026-12-07T04:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T04:30:00.000Z');
	});

	it('T3-02 Monday 09:15 IST exact open is open now', () => {
		const now = DateTime.fromISO('2026-12-07T03:45:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T03:45:00.000Z');
	});

	it('T3-03 one millisecond before Monday open is closed, waits for today 09:15', () => {
		const now = DateTime.fromISO('2026-12-07T03:44:59.999Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T03:45:00.000Z');
	});

	it('T3-04 Monday 15:30 IST exact close is closed, points to Tuesday open', () => {
		const now = DateTime.fromISO('2026-12-07T10:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-08T03:45:00.000Z');
	});

	it('T3-05 Friday 15:30 IST exact close skips the weekend to Monday open', () => {
		const now = DateTime.fromISO('2026-12-11T10:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-06 Saturday noon is closed, points to Monday open', () => {
		const now = DateTime.fromISO('2026-12-12T06:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-07 late Sunday night is closed, points to Monday open', () => {
		const now = DateTime.fromISO('2026-12-13T17:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-08 Monday 00:30 IST while UTC date is Sunday waits for that Monday open', () => {
		const now = DateTime.fromISO('2026-12-06T19:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T03:45:00.000Z');
	});

	it('T3-09 same open Monday instant via a New York clock gives the same UTC answer', () => {
		const now = DateTime.fromISO('2026-12-07T04:30:00.000Z', {
			zone: 'utc',
		}).setZone('America/New_York');
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T04:30:00.000Z');
	});

	it('T3-10 one millisecond before Monday close is still open now', () => {
		const now = DateTime.fromISO('2026-12-07T09:59:59.999Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T09:59:59.999Z');
	});

	it('T3-11 an open time keeps its milliseconds without rounding', () => {
		const now = DateTime.fromISO('2026-12-07T05:12:34.567Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T05:12:34.567Z');
		expect(executeAt.toMillis()).toBe(now.toMillis());
	});

	it('T3-12 an open time already in the India zone comes back on the UTC clock', () => {
		const now = DateTime.fromISO('2026-12-11T12:00:00.000+05:30', {
			setZone: true,
		});
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-11T06:30:00.000Z');
	});

	it('T3-13 a closed time in the India zone returns Tuesday open on the UTC clock', () => {
		const now = DateTime.fromISO('2026-12-07T16:00:00.000+05:30', {
			setZone: true,
		});
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-08T03:45:00.000Z');
	});

	it('T3-14 Saturday 00:00 IST while UTC date is Friday points to Monday open', () => {
		const now = DateTime.fromISO('2026-12-11T18:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-15 the last millisecond of Sunday night points to Monday open', () => {
		const now = DateTime.fromISO('2026-12-13T18:29:59.999Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-16 Monday 00:00 IST while UTC date is Sunday points to that Monday open', () => {
		const now = DateTime.fromISO('2026-12-13T18:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});

	it('T3-17 close on the last day of the year rolls into New Year morning', () => {
		const now = DateTime.fromISO('2026-12-31T10:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2027-01-01T03:45:00.000Z');
	});

	it('T3-18 New Year Friday morning is open with no holiday break', () => {
		const now = DateTime.fromISO('2027-01-01T04:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(true);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2027-01-01T04:00:00.000Z');
	});

	it('T3-19 close on New Year Friday afternoon skips the weekend to Monday open', () => {
		const now = DateTime.fromISO('2027-01-01T10:00:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2027-01-04T03:45:00.000Z');
	});

	it('T3-20 a New York clock on Sunday night before Monday open points to that Monday open', () => {
		const now = DateTime.fromISO('2026-12-07T03:00:00.000Z', {
			zone: 'utc',
		}).setZone('America/New_York');
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-07T03:45:00.000Z');
	});

	it('T3-21 Saturday before 09:15 waits for Monday, not Saturday 09:15', () => {
		const now = DateTime.fromISO('2026-12-12T02:30:00.000Z', { zone: 'utc' });
		const { marketOpen, executeAt } = getExecutionWindow(now);
		expect(marketOpen).toBe(false);
		expect(executeAt.zoneName).toBe('UTC');
		expect(executeAt.toJSON()).toBe('2026-12-14T03:45:00.000Z');
	});
});
