import { DateTime } from 'luxon';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { MARKET_ZONE } from 'types/constants/market';

const marketDate = (year: number, month: number, day: number): DateTime =>
	DateTime.fromObject({ year, month, day }, { zone: MARKET_ZONE });

const observe = (day: DateTime): DateTime => {
	if (day.weekday === 6) {
		return day.minus({ days: 1 });
	}
	if (day.weekday === 7) {
		return day.plus({ days: 1 });
	}
	return day;
};

const nthWeekday = (
	first: DateTime,
	weekday: number,
	occurrence: number,
): DateTime =>
	first.plus({
		days: ((weekday - first.weekday + 7) % 7) + 7 * (occurrence - 1),
	});

// Gregorian computus gives the Easter Sunday used to date Good Friday.
const easterSunday = (year: number): DateTime => {
	const lunarCycle = year % 19;
	const century = Math.floor(year / 100);
	const yearInCentury = year % 100;
	const solarCorrection = Math.floor(century / 4);
	const lunarCorrection = Math.floor(
		(century - Math.floor((century + 8) / 25) + 1) / 3,
	);
	const epact =
		(19 * lunarCycle + century - solarCorrection - lunarCorrection + 15) % 30;
	const weekdayCorrection =
		(32 +
			2 * (century % 4) +
			2 * Math.floor(yearInCentury / 4) -
			epact -
			(yearInCentury % 4)) %
		7;
	const paschalCorrection = Math.floor(
		(lunarCycle + 11 * epact + 22 * weekdayCorrection) / 451,
	);
	const date = epact + weekdayCorrection - 7 * paschalCorrection + 114;
	return marketDate(year, Math.floor(date / 31), (date % 31) + 1);
};

const dateKey = (day: DateTime): string => {
	const iso = day.toISODate();
	if (iso === null) {
		throw new AppError(ErrorCodes.INVALID_MARKET_DATE, 'Invalid DateTime');
	}
	return iso;
};

export const getMarketHolidays = (year: number): string[] => {
	if (!Number.isInteger(year) || year < 1583 || year > 9999) {
		throw new AppError(ErrorCodes.INVALID_MARKET_DATE, `Invalid year: ${year}`);
	}

	const newYear = marketDate(year, 1, 1);
	const lastOfMay = marketDate(year, 5, 31);
	const holidays = [
		nthWeekday(newYear, 1, 3),
		nthWeekday(marketDate(year, 2, 1), 1, 3),
		easterSunday(year).minus({ days: 2 }),
		lastOfMay.minus({ days: (lastOfMay.weekday + 6) % 7 }),
		observe(marketDate(year, 6, 19)),
		observe(marketDate(year, 7, 4)),
		nthWeekday(marketDate(year, 9, 1), 1, 1),
		nthWeekday(marketDate(year, 11, 1), 4, 4),
		observe(marketDate(year, 12, 25)),
	];
	// A Saturday New Year does not close the prior year's last session.
	if (newYear.weekday !== 6) {
		holidays.push(observe(newYear));
	}

	return holidays.map(dateKey).sort();
};

export const isTradingDay = (day: DateTime): boolean => {
	if (!day.isValid) {
		throw new AppError(ErrorCodes.INVALID_MARKET_DATE, 'Invalid DateTime');
	}
	const local = day.setZone(MARKET_ZONE);
	return (
		local.weekday <= 5 &&
		!getMarketHolidays(local.year).includes(dateKey(local))
	);
};
