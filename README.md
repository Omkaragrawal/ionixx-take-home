# Order Splitter

> **A note on timing.** This submission took longer than planned. I had a splint on my
> right thumb and could not type code by hand, so I designed the solution, wrote it out as
> pseudo code, and used Claude Code to turn it into TypeScript under my direction.
> [ANSWERS.md](ANSWERS.md) (question 5) describes how I worked.

A small Express 5 + TypeScript HTTP service that splits a partner's model-portfolio
order (BUY or SELL, an INR amount) into per-stock amounts and share quantities, says
when to execute it on the NSE, and returns order history. It runs on Knex over SQLite
(in-memory by default) or Postgres. There is no build step: the TypeScript runs
directly with `tsx`.

## Requirements

- Node.js 22, 24 or 26 (`>=22.22.1`), tested on 22 and 26. The app uses `tsx`.
  The Knex CLI relies on Node's native TypeScript type-stripping to load
  `knexfile.ts`, migrations and seeds. It has been on by default since Node 22.18.
- npm `>=10`.

## Setup and running

```bash
npm ci                   # install exactly what package-lock.json pins
npm start                # run the app once (tsx src/index.ts)
npm run dev              # run with reload on change (tsx watch)
npm test                 # run the test suite once (vitest run)
npm run test:coverage    # run the suite with a coverage report
```

The server listens on `PORT` (default `3000`). On every boot it runs the database
migrations and the seed before it serves (see [Database and persistence](#database-and-persistence)).

## Environment variables

Every variable is read and validated through `src/env.ts` (Zod). A blank or
whitespace-only value counts as unset, so its default applies.

| Variable                | Default       | Notes                                                                                        |
| ----------------------- | ------------- | -------------------------------------------------------------------------------------------- |
| `NODE_ENV`              | `development` | Lower-cased on read.                                                                         |
| `PORT`                  | `3000`        | Integer 1 to 65535.                                                                          |
| `DB_CLIENT`             | `sqlite`      | `sqlite` (better-sqlite3) or `pg` (Postgres).                                                |
| `SQLITE_FILE`           | _(none)_      | SQLite only. Unset or blank means an in-memory database (`:memory:`). Set a path for a file. |
| `PG_URL`                | _(none)_      | Postgres only. A full connection string. When set, the `PG*` parts below are ignored.        |
| `PGHOST`                | `localhost`   | Postgres only.                                                                               |
| `PGPORT`                | `5432`        | Postgres only.                                                                               |
| `PGUSER`                | _(none)_      | Postgres only. Required when `DB_CLIENT=pg` and `PG_URL` is not set.                         |
| `PGPASSWORD`            | _(none)_      | Postgres only. Required when `DB_CLIENT=pg` and `PG_URL` is not set.                         |
| `PGDATABASE`            | _(none)_      | Postgres only. Required when `DB_CLIENT=pg` and `PG_URL` is not set.                         |
| `QUANTITY_DECIMALS`     | `3`           | Integer 0 to 8. How many decimal places a share quantity may have.                           |
| `ALLOW_INACTIVE_STOCKS` | `true`        | When `false`, an order that includes a known inactive stock is rejected with `422`.          |

## Database and persistence

On every boot the app runs `migrate.latest()` and then an idempotent `seed.run()`. The
seed inserts two reference stocks, `AAPL` (`US0378331005`) and `TSLA` (`US88160R1014`),
each at the default listed price `100`. Running the seed again never duplicates or resets
a row.

The default database is in memory and does not survive a restart. With `DB_CLIENT=sqlite`
(the default) and `SQLITE_FILE` unset or blank, the database lives in memory (`:memory:`)
and is gone when the process stops.

Persistence is opt-in. Set `SQLITE_FILE` to a path for a file-backed SQLite database, or
`DB_CLIENT=pg` (with `PG_URL`, or `PGUSER`/`PGPASSWORD`/`PGDATABASE`) for Postgres.

An existing database must be reset after pulling. The `create_stocks` migration was edited
in place (nothing is deployed), so an already-migrated file or Postgres database needs:

```bash
npm run db:reset   # rolls everything back, then re-runs migrations and the seed
```

## API

Base URL in the examples is `http://localhost:3000`. All amounts are in INR.

### Create an order

```bash
curl -i -X POST http://localhost:3000/users/42/orders \
  -H 'Content-Type: application/json' \
  -d '{
    "side": "BUY",
    "amount": 100,
    "portfolio": [
      { "isin": "US0378331005", "weight": 60 },
      { "isin": "US88160R1014", "weight": 40 }
    ]
  }'
```

Responds `201 Created` with the order receipt:

```json
{
	"orderId": "179661780000012345",
	"userId": "42",
	"side": "BUY",
	"amount": "100",
	"uninvestedRemainder": "0",
	"quantityPrecision": 3,
	"executeAt": "2026-12-07T04:30:00.000Z",
	"marketOpen": true,
	"createdAt": "2026-12-07T04:30:00.000Z",
	"lines": [
		{
			"isin": "US0378331005",
			"symbol": "AAPL",
			"weight": "60",
			"price": "100",
			"targetAmount": "60",
			"amount": "60",
			"quantity": "0.600"
		},
		{
			"isin": "US88160R1014",
			"symbol": "TSLA",
			"weight": "40",
			"price": "100",
			"targetAmount": "40",
			"amount": "40",
			"quantity": "0.400"
		}
	]
}
```

### List a user's orders

```bash
curl 'http://localhost:3000/users/42/orders?limit=20&offset=0'
```

Responds `200 OK` with the user's orders, newest first, each the same `Order` object as
above:

```text
{
  "orders": [ <Order>, <Order>, ... ],
  "limit": 20,
  "offset": 0
}
```

### Get one order

```bash
curl http://localhost:3000/users/42/orders/179661780000012345
```

Responds `200 OK` with the single `Order` object (same shape as the create response), or
`404` if it does not exist or belongs to another user.

### Response field types

The split arithmetic is exact, so every money, weight, price, amount and quantity value is
a JSON string rather than a JSON number. `quantity` is zero-padded to `quantityPrecision`
places, for example `"0.600"`. `orderId` and `userId` are strings too. The JSON numbers in
a success response are `quantityPrecision`, and `limit` and `offset` on the list reply.
`marketOpen` is a boolean, and `executeAt` and `createdAt` are UTC ISO-8601 strings ending
in `Z`. In an error response, `status` is a JSON number.

### Errors

Errors use RFC 9457 `application/problem+json`, with an extra `code` field. For example,
an order whose weights do not sum to 100 is rejected before it reaches the controller:

```json
{
	"type": "about:blank",
	"title": "Bad Request",
	"status": 400,
	"instance": "/users/42/orders",
	"code": "OS-0000-0000-0000-002",
	"errors": {
		"formErrors": [],
		"fieldErrors": { "portfolio": ["Weights must sum to 100"] }
	}
}
```

`detail`, `errors` and other optional keys are omitted when they are empty.

The `code` field reads `OS-<controller>-<service>-<repository>-<error>`. Each layer fills
in its own part as the error travels outward, and any layer that was not involved reads
`0000`. So a body validation failure (caught before any controller runs) is
`OS-0000-0000-0000-002`, while the same validation code raised by the create controller's
own param check is `OS-OR01-0000-0000-002`.

Each request failure returns a status and a `code`:

| Status | Meaning               | `code` ends | When                                                                         |
| ------ | --------------------- | ----------- | ---------------------------------------------------------------------------- |
| `400`  | Bad Request           | `-002`      | Request body, params or query fail validation (`errors` carries the detail). |
| `400`  | Bad Request           | `-003`      | The request body is not valid JSON.                                          |
| `404`  | Not Found             | `-001`      | No such route or HTTP method.                                                |
| `404`  | Not Found             | `-005`      | The order does not exist, or belongs to another user (nothing is leaked).    |
| `413`  | Content Too Large     | `-004`      | The body is over the 100 KB `express.json()` limit.                          |
| `422`  | Unprocessable Content | `-006`      | A known inactive stock is included while `ALLOW_INACTIVE_STOCKS=false`.      |
| `422`  | Unprocessable Content | `-007`      | Every line rounds down to 0 shares (the amount is too small to buy any).     |

A `500` logs its cause to the console and returns a problem card that does not include it.

## Validation rules

- `userId` (path): matches `^\d{1,10}$` and is stored as text, so `0042` stays distinct
  from `42`.
- `orderId` (path): matches `^\d{18}$` and is parsed to a bigint; anything else is a
  `400`.
- `side`: uppercased, then must be `BUY` or `SELL`.
- `amount`: a number or a plain-decimal string, greater than 0, at most `1000000000000`,
  with at most 2 decimal places. A float with noise such as `0.30000000000000004` is
  rejected for having too many decimal places, rather than being rounded.
- `weight`: greater than 0, at most 100, at most 4 decimal places. All weights in a
  portfolio must sum to exactly 100.
- `price` (optional, per line): greater than 0, at most `1000000000000`, and a multiple of
  `0.05`.
- `isin`: trimmed and uppercased, then 1 to 50 characters. There is no ISIN format check,
  and a duplicate ISIN within one portfolio is rejected.
- `portfolio`: at least 1 line. There is no maximum line count; the 100 KB
  `express.json()` body limit is the bound, and exceeding it returns `413`.
- List query: `limit` is an integer 1 to 100 (default 20) and `offset` an integer 0 or
  more (default 0). A blank value falls back to the default.

## Features

- BUY and SELL split the same way. There is no check that the user holds the shares to
  sell.
- If a line sends a `price`, that price is used for the order; otherwise the stock's stored
  listed price applies (the default is `100`). A price sent on a line does not change the
  stored price.
- `QUANTITY_DECIMALS` (0 to 8, default 3) sets how many decimal places a quantity may have.
  Quantities are always rounded down, and the leftover money is reported as
  `uninvestedRemainder`.
- The first time an ISIN is seen it is added to the stock list, with its ISIN as its symbol
  and the ordering user recorded as its creator.

## Logging and response timing

- Every request is logged to the console by `morgan` in the format
  `:method :url :status :res[x-response-time]`, for example
  `POST /users/42/orders 201 12.345ms`.
- Every response carries an `X-Response-Time` header (from the `response-time` package),
  formatted as `<n>.<3 digits>ms`.
- `helmet` sets security headers (and removes `X-Powered-By`), `cors` adds permissive
  cross-origin headers, and `compression` gzips large replies.

## Dependencies

### Runtime (`dependencies`)

| Package          | Why it is here                                                          |
| ---------------- | ----------------------------------------------------------------------- |
| `better-sqlite3` | SQLite driver for Knex, the default (in-memory or file) database.       |
| `bignumber.js`   | Exact decimal arithmetic for money, weights, prices and quantities.     |
| `compression`    | Gzip/deflate compression of responses.                                  |
| `cors`           | Sets CORS headers so browser clients on other origins can call the API. |
| `express`        | HTTP server and routing (Express 5).                                    |
| `helmet`         | Security-related HTTP response headers.                                 |
| `knex`           | SQL query builder, migrations and seeds (SQLite or Postgres).           |
| `luxon`          | Time-zone-aware date and time for the NSE execution window.             |
| `morgan`         | Request logging to the console.                                         |
| `nanoid`         | Random digit suffix used to build generated bigint ids.                 |
| `pg`             | PostgreSQL driver for Knex when `DB_CLIENT=pg`.                         |
| `response-time`  | Adds the `X-Response-Time` header.                                      |
| `zod`            | Request and environment validation and parsing.                         |

### Development (`devDependencies`)

| Package                             | Why it is here                                           |
| ----------------------------------- | -------------------------------------------------------- |
| `@commitlint/cli`                   | Checks commit messages on the `commit-msg` hook.         |
| `@commitlint/config-conventional`   | Conventional Commits rule set for commitlint.            |
| `@eslint/js`                        | ESLint's recommended JavaScript rules.                   |
| `@stylistic/eslint-plugin`          | Stylistic/formatting ESLint rules.                       |
| `@types/compression`                | TypeScript types for `compression`.                      |
| `@types/cors`                       | TypeScript types for `cors`.                             |
| `@types/express`                    | TypeScript types for `express`.                          |
| `@types/luxon`                      | TypeScript types for `luxon`.                            |
| `@types/morgan`                     | TypeScript types for `morgan`.                           |
| `@types/node`                       | TypeScript types for the Node.js runtime.                |
| `@types/pg`                         | TypeScript types for `pg`.                               |
| `@types/response-time`              | TypeScript types for `response-time`.                    |
| `@types/supertest`                  | TypeScript types for `supertest`.                        |
| `@vitest/coverage-v8`               | V8 coverage provider for Vitest.                         |
| `eslint`                            | The linter.                                              |
| `eslint-config-prettier`            | Turns off ESLint rules that clash with Prettier.         |
| `eslint-import-resolver-typescript` | Resolves TypeScript path aliases for the import rules.   |
| `eslint-plugin-import-x`            | Import ordering and correctness rules.                   |
| `git-cz`                            | Commitizen prompt for Conventional Commits.              |
| `globals`                           | Predefined global-variable lists for ESLint.             |
| `husky`                             | Git hooks (`pre-commit`, `commit-msg`).                  |
| `lint-staged`                       | Runs the formatter and linter on staged files.           |
| `prettier`                          | Code and docs formatter.                                 |
| `sort-package-json`                 | Keeps `package.json` keys sorted.                        |
| `standard-version`                  | Version bump and CHANGELOG from Conventional Commits.    |
| `supertest`                         | Drives HTTP requests against the app in tests.           |
| `tsx`                               | Runs the TypeScript app directly (no build), with watch. |
| `typescript`                        | The TypeScript compiler, used for type-checking only.    |
| `typescript-eslint`                 | TypeScript parser and rules for ESLint.                  |
| `vitest`                            | The test runner.                                         |
