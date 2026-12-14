import type { NextFunction, Request, Response } from 'express';
import { DateTime } from 'luxon';

import { env } from 'env';
import { AppError } from 'errors/AppError';
import { OrderSchemas } from 'schemas/orderSchemas';
import { orderService } from 'services/orderService';
import type { CreateOrderBody } from 'types/schemas/order';

// Params and query are parsed in the try so a ZodError gets this controller's code.
// The body was already validated and sanitised by validateBody in the router.
export const createOrder = async (
	req: Request<Record<string, string>, unknown, CreateOrderBody>,
	res: Response,
	next: NextFunction,
): Promise<void> => {
	try {
		const { userId } = OrderSchemas.userParams.parse(req.params);
		const order = await orderService.placeOrder(
			userId,
			req.body,
			{
				quantityDecimals: env.QUANTITY_DECIMALS,
				allowInactiveStocks: env.ALLOW_INACTIVE_STOCKS,
			},
			DateTime.utc(),
		);
		res.status(201).json(order);
	} catch (error) {
		next(AppError.from(error).addContext({ controller: 'order.createOrder' }));
	}
};

export const listOrders = async (
	req: Request,
	res: Response,
	next: NextFunction,
): Promise<void> => {
	try {
		const { userId } = OrderSchemas.userParams.parse(req.params);
		const { limit, offset } = OrderSchemas.listQuery.parse(req.query);
		const orders = await orderService.listOrders(userId, { limit, offset });
		res.status(200).json({ orders, limit, offset });
	} catch (error) {
		next(AppError.from(error).addContext({ controller: 'order.listOrders' }));
	}
};

export const getOrder = async (
	req: Request,
	res: Response,
	next: NextFunction,
): Promise<void> => {
	try {
		const { userId, orderId } = OrderSchemas.orderParams.parse(req.params);
		const order = await orderService.getOrder(userId, orderId);
		res.status(200).json(order);
	} catch (error) {
		next(AppError.from(error).addContext({ controller: 'order.getOrder' }));
	}
};
