import express, { type Router } from 'express';

import {
	createOrder,
	getOrder,
	listOrders,
} from 'controllers/ordersController';
import { validateBody } from 'middleware/validate';
import { OrderSchemas } from 'schemas/orderSchemas';

// mergeParams keeps :userId from the mount path (/users/:userId/orders) visible here.
// The body validator runs before createOrder, so a body error carries no controller code.
export const OrdersRouter: Router = express.Router({ mergeParams: true });

OrdersRouter.post('/', validateBody(OrderSchemas.createOrder), createOrder);
OrdersRouter.get('/', listOrders);
OrdersRouter.get('/:orderId', getOrder);
