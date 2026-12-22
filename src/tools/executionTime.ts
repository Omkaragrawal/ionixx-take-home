import type { DateTime } from 'luxon';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { isTradingDay } from 'tools/marketCalendar';
import { MARKET_CLOSE, MARKET_OPEN, MARKET_ZONE } from 'types/constants/market';
import type { ExecutionWindow } from 'types/tools/executionTime';

export const getExecutionWindow = (now: DateTime): ExecutionWindow => {
	if (!now.isValid) {
		throw new AppError(ErrorCodes.INVALID_MARKET_DATE, 'Invalid DateTime');
	}
	const local = now.setZone(MARKET_ZONE);
	const nowMs = local.toMillis();
	const open = local.set(MARKET_OPEN);

	if (isTradingDay(local)) {
		if (nowMs < open.toMillis()) {
			return { executeAt: open.toUTC(), marketOpen: false };
		}
		if (nowMs < local.set(MARKET_CLOSE).toMillis()) {
			return { executeAt: now.toUTC(), marketOpen: true };
		}
	}

	let next = open.plus({ days: 1 });
	while (!isTradingDay(next)) {
		next = next.plus({ days: 1 });
	}
	return { executeAt: next.toUTC(), marketOpen: false };
};
