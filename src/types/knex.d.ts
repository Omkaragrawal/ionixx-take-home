import type { Knex } from 'knex';

import type { OrderLine, OrderLineInsert } from 'types/database/orderLine';
import type { Stock, StockInsert, StockUpdate } from 'types/database/stock';

// Register tables so knex('stocks') is fully typed (return rows, where clauses,
// and insert/update payloads). Module augmentation requires `interface`.
declare module 'knex/types/tables' {
	// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface is required to merge into knex's Tables
	interface Tables {
		stocks: Knex.CompositeTableType<Stock, StockInsert, StockUpdate>;
		order_lines: Knex.CompositeTableType<OrderLine, OrderLineInsert>;
	}
}
