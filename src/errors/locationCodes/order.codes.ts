// Location codes: controllers ORnn, services 10nn, stock repo 50nn, order-line repo 51nn.

export const orderControllerCodes = {
	createOrder: 'OR01',
	listOrders: 'OR02',
	getOrder: 'OR03',
} as const;

export const orderServiceCodes = {
	placeOrder: '1001',
	listOrders: '1002',
	getOrder: '1003',
} as const;

export const orderRepositoryCodes = {
	stockInsertMissing: '5001',
	stockFindByIsins: '5002',
	orderLineInsertMany: '5101',
	orderLineFindOrderIds: '5102',
	orderLineFindByOrderIds: '5103',
	orderLineInsert: '5104',
} as const;
