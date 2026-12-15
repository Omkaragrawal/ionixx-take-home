import type { DateTime } from 'luxon';

import { MARKET_CLOSE, MARKET_OPEN, MARKET_ZONE } from 'types/constants/market';
import type { ExecutionWindow } from 'types/tools/executionTime';

export const getExecutionWindow = (now: DateTime): ExecutionWindow => {
	const t = now.setZone(MARKET_ZONE);
	const tMs = t.toMillis();
	const open = t.set(MARKET_OPEN);
	const isWeekday = t.weekday <= 5;
	const beforeOpen = tMs < open.toMillis();
	const beforeClose = tMs < t.set(MARKET_CLOSE).toMillis();

	if (isWeekday && !beforeOpen && beforeClose) {
		return { executeAt: now.toUTC(), marketOpen: true };
	}

	let next = open;
	if (!(isWeekday && beforeOpen)) {
		next = next.plus({ days: 1 });
	}
	if (next.weekday > 5) {
		next = next.plus({ weeks: 1 }).set({ weekday: 1 });
	}

	return { executeAt: next.toUTC(), marketOpen: false };
};
