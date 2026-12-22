import { ISIN_PATTERN } from 'types/constants/order';

export const isValidIsin = (isin: string): boolean => {
	if (!ISIN_PATTERN.test(isin)) {
		return false;
	}

	// 'A' is char code 65, so A..Z become 10..35.
	const digits = isin.replace(/[A-Z]/g, (letter) =>
		String(letter.charCodeAt(0) - 55),
	);
	let sum = 0;

	for (let offset = 0; offset < digits.length; offset++) {
		const digit = Number(digits[digits.length - 1 - offset]);
		const weighted = offset % 2 === 0 ? digit : digit * 2;
		sum += weighted > 9 ? weighted - 9 : weighted;
	}

	return sum % 10 === 0;
};
