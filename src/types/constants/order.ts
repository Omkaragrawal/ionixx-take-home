// Literal limits shared by the order request schemas and the split logic.
// Values compared against BigNumber amounts, weights and prices are strings so
// they are constructed exactly, never from a float. Plain exported values, no
// enum (the knex CLI path rejects enums; see AGENTS.md).

export const SIDES = ['BUY', 'SELL'] as const;

export const AMOUNT_MAX = '1000000000000';
export const AMOUNT_DECIMALS = 2;

export const WEIGHT_MAX = '100';
export const WEIGHT_DECIMALS = 4;
export const WEIGHT_SUM = '100';

export const PRICE_TICK = '0.05';
// A line price shares the order-amount ceiling so a huge price cannot overflow the
// decimal(17,4) storage column, which on Postgres is a 500 rather than a clean 400.
export const PRICE_MAX = AMOUNT_MAX;

export const ISIN_PATTERN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

export const LIST_LIMIT_MIN = 1;
export const LIST_LIMIT_MAX = 100;
export const LIST_LIMIT_DEFAULT = 20;
export const LIST_OFFSET_MIN = 0;
export const LIST_OFFSET_DEFAULT = 0;

export const USER_ID_PATTERN = /^\d{1,10}$/;
export const ORDER_ID_PATTERN = /^\d{18}$/;

// A numeric string must be a plain decimal before BigNumber parses it, so that
// '0x10' (16), '1e2' (100) and ' 100 ' (100) are rejected, not silently parsed.
export const DECIMAL_STRING_PATTERN = /^\d+(\.\d+)?$/;

// A list-query count (limit/offset) must be a digits-only string before it is
// turned into a number: Number('1.00000000000000001') is 1, which would wrongly
// pass an integer check.
export const INTEGER_STRING_PATTERN = /^\d+$/;
