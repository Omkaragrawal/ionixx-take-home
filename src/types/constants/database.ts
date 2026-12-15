// SQLite allows at most 500 rows per multi-row insert (knex uses UNION ALL SELECT).
export const INSERT_CHUNK_SIZE = 500;

// Mirrors the stocks migration's price defaultTo(100); migrations can't import app code.
export const DEFAULT_STOCK_PRICE = 100;
