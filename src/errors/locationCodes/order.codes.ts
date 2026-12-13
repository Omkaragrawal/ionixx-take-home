// Location codes: controllers ORnn, services 10nn, stock repo 50nn,
// order-line repo 51nn, order repo 52nn.

export const orderControllerCodes = {
	'order.createOrder': 'OR01',
	'order.listOrders': 'OR02',
	'order.getOrder': 'OR03',
} as const;

export const orderServiceCodes = {
	'order.placeOrder': '1001',
	'order.listOrders': '1002',
	'order.getOrder': '1003',
} as const;

export const orderRepositoryCodes = {
	'stock.insertMissing': '5001',
	'stock.findByIsins': '5002',
	'orderLine.insertMany': '5101',
	'orderLine.findByOrderIds': '5103',
	'orderLine.insert': '5104',
	'orderLine.findById': '5105',
	'order.insert': '5201',
	'order.findByUser': '5202',
	'order.findById': '5203',
	'order.insertMany': '5204',
} as const;
