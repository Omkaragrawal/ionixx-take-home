# Answers

## 1. What was your approach (thought process) to tackling this project?

The service is built in explicit layers: `router -> controller -> service -> repository`
over Knex. Each layer has one job, which keeps HTTP concerns out of the business logic
and database concerns out of the service.

The two pieces of real logic, the portfolio split and the NYSE execution window, are
written as pure functions in `src/tools/` (`splitOrder`, `getExecutionWindow`). They take
plain inputs and return plain results, so they can be unit-tested directly, without HTTP
or a database, before any wiring exists.

All money, weight, price and quantity arithmetic is done with `bignumber.js`, and all
date and time handling with Luxon, converting to those types at the boundary and back to
strings or ISO timestamps on the way out. Floats are never used for amounts, so a value
such as `0.30000000000000004` is rejected for having too many decimal places rather than
rounded.

Requests and environment variables are parsed and validated with Zod. Errors go through a
single catalogue (`src/errors/`): every error type has one entry with a status, title and
numeric code, and responses are RFC 9457 `application/problem+json`. The database client
is chosen at runtime (SQLite in memory by default, file SQLite or Postgres optional), so
the default needs no setup and leaves nothing behind on restart.

The work followed the test cases first: each behaviour was written as a failing test, then
the smallest code to make it pass.

## 2. What assumptions did you make?

1. The market is the NYSE, in `America/New_York` (ET). It uses the regular
   session only, from 09:30 (inclusive) to 16:00 (exclusive) on trading days.
   The calendar computes today's 10 holiday rules for every year from 1583 to
   9999, with no historical holiday changes. It observes fixed-date Saturday
   holidays on Friday and Sunday holidays on Monday. A Saturday New Year's Day
   leaves the preceding Friday open. Early closes and unscheduled closures are
   outside the model.
2. All amounts are in USD. An unknown or unpriced stock uses a default listed
   price of $100. Prices supplied on an order deliberately use a `0.05` tick.
3. A `SELL` order splits exactly like a `BUY` order, and there is no check that the user
   holds the shares being sold.
4. A price sent on a line is used for that order, but it never updates the stock's stored
   listed price.
5. Each line's weight is a percentage, and the weights in one portfolio must sum to exactly 100.
6. Share quantities are always rounded down to `QUANTITY_DECIMALS` places, and the leftover
   money is returned as `uninvestedRemainder`.

## 3. What challenges did you face when creating your solution?

Every id is an 18-digit bigint, and the database drivers do not return it cleanly by
default: better-sqlite3 hands an integer back as a lossy JS `number`, and Postgres returns
`int8` as a string. The ids are read back by selecting the column as text and converting
with `BigInt`, and on Postgres with a dedicated `int8` parser, so an 18-digit id survives
the round trip exactly.

Ids are generated in the app as `Date.now()` plus five random digits. A single multi-row
insert stamps every id in the same millisecond, so with random digits alone a large order
would hit a duplicate roughly 5% of the time. `createIds(count)` draws ids into a set and
regenerates any same-millisecond clash until it holds `count` distinct ids, so the ids in
one batch are unique. That set is per batch, not shared across calls, so two separate
inserts into the same table in the same millisecond can still draw the same suffix, about
1 in 100,000 per pair, and that insert then fails with a 500. There is no guarantee across
processes either. A production fix is to put a worker or node id into the id, or to let the
database generate ids.

All arithmetic uses `bignumber.js` and is exact. The storage is not exact: the
`decimal(p, s)` columns are stored as 8-byte floats in SQLite (and parsed with `Number` in
Postgres), which holds about 15 to 17 significant digits. For the values this service
handles that is enough, and reads are rounded back to each column's scale, so a stored
`33.327` reads back as `"33.327"` and not `"33.327000000000005"`. The accepted trade-off is
possible precision loss on extreme values, for example very large amounts carrying cents,
or 7-decimal quantities on large orders. The fix, if that ever matters, is to store these
columns as text or exact decimal strings and convert with `bignumber.js` at the repository
boundary.

An in-memory SQLite database lives inside a single connection, so the pool is pinned to
exactly one connection (`min: 1, max: 1`). A transaction then holds the only connection
while it is open, so `placeOrder` does all of its reads and checks first and opens
`db.transaction` only for the writes, passing the transaction handle to every call inside
it. A thrown error still rolls the transaction back.

A request for an order that does not exist, or that belongs to another user, returns the
same `404` (`ORDER_NOT_FOUND`) and reveals nothing about whether the id exists. A `500`
logs its internal cause with `console.error`, and the `problem+json` reply does not expose
that cause.

Every error type lives in one catalogue, and the response `code`
(`OS-<controller>-<service>-<repository>-<error>`) records the path an error took, with
`0000` for any layer it did not pass through. Each layer fills in only its own part,
innermost first, so every failure is traceable from its code alone.

## 4. If you were to migrate your code from its current standalone format to a fully functional production environment, what are some changes and controls you would put in place (e.g. security controls)?

1. Authenticate partners (OAuth2 client credentials, or mTLS) and authorize each call
   against the `userId` it acts for, instead of trusting the path.
2. Accept an `Idempotency-Key` header on `POST`, so a retried order is not placed twice.
3. Rate-limit requests per partner.
4. Add early closes at 13:00 ET on the day after Thanksgiving, July 3 and
   December 24 when they are trading days. Add a way to record unscheduled
   closures and add settlement rules. `nyse-holidays` is an alternative to the
   computed calendar. Its last release was in May 2022, it uses `dayjs`, and it
   does not cover early closes.
5. Move the decimal columns to text or exact-decimal storage, so there is no float round
   trip. The arithmetic is already exact; only storage loses precision today.
6. Run managed Postgres, and apply migrations through CI rather than on every boot.
7. Replace `morgan` console logging with structured logs, metrics and distributed tracing.
8. Keep an audit trail of who placed or changed what, and when.
9. Set explicit body-size and request-timeout limits for production load.
10. Load database credentials and keys from a secrets manager instead of plain environment
    variables.

### Switching the tick to 0.01

1. Set `PRICE_TICK` in `src/types/constants/order.ts:15` to `'0.01'`. The
   database already stores cents in `decimal(17,4)`.
2. Update T4-14 in `tests/schemas/orderSchemas.test.ts:82`, QA-06 in
   `tests/qa/qa.http.test.ts:275` and QA-07 in
   `tests/qa/qa.modules.test.ts:52`. Prices such as `2450.03` become valid.
3. Update the price tick rule in `README.md` and `ANSWERS.md`. Revise the README example "Price outside the 0.05 tick" because `190.12` becomes valid.

## 5. If you've used LLMs to solve the challenge, describe how and where you've used it and how did it help you in tackling the challenge? Provide specific examples and details

I could not type code by hand while my right thumb was in a splint, so I worked by
designing and directing rather than typing. I wrote the solution as pseudo code and
specific instructions, and Claude (through Claude Code) wrote the TypeScript from them.

Planning. Before any code existed I talked the design through with Claude: the layers,
exact decimals with `bignumber.js`, Luxon for the NSE window, the generated bigint ids,
the error-code format and the database modes. Claude often laid out options; I chose
between them and set the rules the code had to follow.

Implementation. I gave the work to Claude one plan task at a time, with pseudo code and
specific instructions, and reviewed most of the code before committing it. When I
disagreed I asked for changes. Some of the decisions I made during review:

- value restrictions belong in Zod and the repositories, not in database `CHECK`s or enums;
- every table gets `created_at`/`updated_at`, and the seed uses fixed ids;
- repositories and the service became classes with a `@withContext` decorator instead of
  wrapper functions;
- `placeOrder`'s transaction covers only the database writes, with all checks done first;
- `cors` is mounted with the other middleware.

Market holidays. I relied heavily on Claude for the NYSE holiday calendar. Claude worked
out the holiday rules: the fixed-date holidays, the ones that fall on a set weekday such
as the third Monday in January, and Good Friday, which it derives from the Gregorian
Easter calculation. It also worked out the observance rules, including the exception
that a Saturday New Year's Day is not observed, and checked the computed 2026 to 2028
dates against the calendar NYSE publishes. I decided what the calendar should cover
(regular sessions only, with no early closes) and reviewed the tests.

Test cases. Antigravity drafted the test cases for each task from the plan. I reviewed and
approved them before the code was written, and each approved case became a test.

This let me finish the challenge while I could not type. The design, the trade-offs in the
answers above and the review decisions are mine, and I am happy to walk through the code
and the reasoning behind it.
