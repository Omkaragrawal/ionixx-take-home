import { BigNumber } from 'bignumber.js';
import { z } from 'zod';

import {
	AMOUNT_DECIMALS,
	AMOUNT_MAX,
	DECIMAL_STRING_PATTERN,
	INTEGER_STRING_PATTERN,
	ISIN_MAX_LENGTH,
	LIST_LIMIT_DEFAULT,
	LIST_LIMIT_MAX,
	LIST_LIMIT_MIN,
	LIST_OFFSET_DEFAULT,
	LIST_OFFSET_MIN,
	ORDER_ID_PATTERN,
	PRICE_MAX,
	PRICE_TICK,
	SIDES,
	USER_ID_PATTERN,
	WEIGHT_DECIMALS,
	WEIGHT_MAX,
	WEIGHT_SUM,
} from 'types/constants/order';
import type { CreateOrderBody } from 'types/schemas/order';

// A money/weight/price field: accepts a number or a plain-decimal string and
// transforms it into a BigNumber. A JS number keeps its float noise (e.g.
// 0.30000000000000004 has 17 dp) so the decimal-places bound rejects it rather
// than silently rounding. The plain-decimal pattern keeps '' and 'abc' from
// reaching BigNumber (which throws on them), and z.number() rejects NaN and
// ±Infinity, so every value that reaches new BigNumber() parses to a finite one.
const decimalField = (rules: {
	max?: string;
	decimals?: number;
	multipleOf?: string;
}): z.ZodType<BigNumber> =>
	z
		.union([z.number(), z.string()])
		.transform((value, ctx): BigNumber => {
			if (typeof value === 'string' && !DECIMAL_STRING_PATTERN.test(value)) {
				ctx.addIssue({
					code: 'custom',
					message: 'Expected a plain decimal number',
				});
				return z.NEVER;
			}
			return new BigNumber(value);
		})
		.refine((value) => value.gt(0), 'Must be greater than 0')
		.refine(
			(value) => rules.max === undefined || value.lte(rules.max),
			'Exceeds the maximum allowed',
		)
		.refine(
			(value) =>
				rules.decimals === undefined ||
				(value.decimalPlaces() ?? 0) <= rules.decimals,
			'Too many decimal places',
		)
		.refine(
			(value) =>
				rules.multipleOf === undefined || value.mod(rules.multipleOf).isZero(),
			'Must be a multiple of the tick size',
		);

const sideSchema = z.string().toUpperCase().pipe(z.enum(SIDES));

// Trimmed and uppercased first, then checked non-empty and within the length
// limit, so '   ' (empty after trim) and a 51-character isin are both rejected.
const isinSchema = z.string().trim().toUpperCase().min(1).max(ISIN_MAX_LENGTH);

const portfolioItemSchema = z.object({
	isin: isinSchema,
	weight: decimalField({ max: WEIGHT_MAX, decimals: WEIGHT_DECIMALS }),
	price: decimalField({ max: PRICE_MAX, multipleOf: PRICE_TICK }).optional(),
});

const createOrder: z.ZodType<CreateOrderBody> = z
	.object({
		side: sideSchema,
		amount: decimalField({ max: AMOUNT_MAX, decimals: AMOUNT_DECIMALS }),
		portfolio: z.array(portfolioItemSchema).min(1),
	})
	.superRefine((body, ctx) => {
		const total = body.portfolio.reduce(
			(sum, item) => sum.plus(item.weight),
			new BigNumber(0),
		);
		if (!total.eq(WEIGHT_SUM)) {
			ctx.addIssue({
				code: 'custom',
				path: ['portfolio'],
				message: `Weights must sum to ${WEIGHT_SUM}`,
			});
		}

		const seen = new Set<string>();
		body.portfolio.forEach((item, index) => {
			if (seen.has(item.isin)) {
				ctx.addIssue({
					code: 'custom',
					path: ['portfolio', index, 'isin'],
					message: 'Duplicate ISIN in portfolio',
				});
			} else {
				seen.add(item.isin);
			}
		});
	});

const userParams = z.object({ userId: z.string().regex(USER_ID_PATTERN) });

const orderParams = z.object({
	userId: z.string().regex(USER_ID_PATTERN),
	orderId: z
		.string()
		.regex(ORDER_ID_PATTERN)
		.transform((value) => BigInt(value)),
});

// A blank query value ('') means unset, so the default applies. Without this,
// '' would fail the digits-only check instead of defaulting (and the old
// z.coerce.number('') === 0 trap, see src/MISTAKES.md, is avoided).
const blankToUndefined = (value: unknown): unknown =>
	typeof value === 'string' && value.trim() === '' ? undefined : value;

const listQuery = z.object({
	limit: z.preprocess(
		blankToUndefined,
		z
			.string()
			.regex(INTEGER_STRING_PATTERN)
			.transform((value) => Number(value))
			.pipe(z.number().int().min(LIST_LIMIT_MIN).max(LIST_LIMIT_MAX))
			.default(LIST_LIMIT_DEFAULT),
	),
	offset: z.preprocess(
		blankToUndefined,
		z
			.string()
			.regex(INTEGER_STRING_PATTERN)
			.transform((value) => Number(value))
			.pipe(z.number().int().min(LIST_OFFSET_MIN))
			.default(LIST_OFFSET_DEFAULT),
	),
});

export const OrderSchemas = { createOrder, userParams, orderParams, listQuery };
