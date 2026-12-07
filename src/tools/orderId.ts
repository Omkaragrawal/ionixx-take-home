import { customAlphabet } from 'nanoid';

const suffix = customAlphabet('0123456789', 5);

// Date.now() (not Luxon) here by approved exception to AGENTS.md's Date rule:
// 13-digit epoch ms + 5 random digits = an 18-digit bigint that fits int64.
// The 13-digit epoch width holds until the year 2286.
export const createOrderId = (): bigint => BigInt(`${Date.now()}${suffix()}`);
