import {
	orderControllerCodes,
	orderRepositoryCodes,
	orderServiceCodes,
} from 'errors/locationCodes/order.codes';

// Per-layer maps with a '0000' default for any layer left without context.

export const controllerCodes = {
	default: '0000',
	...orderControllerCodes,
} as const;

export const serviceCodes = { default: '0000', ...orderServiceCodes } as const;

export const repositoryCodes = {
	default: '0000',
	...orderRepositoryCodes,
} as const;
