import { sql } from "drizzle-orm";
import { timestamp, uuid } from "drizzle-orm/pg-core";
import { uuidv7 } from "uuidv7";

/** Time-ordered UUIDs keep primary-key inserts index friendly at high write volume. */
export const id = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());

/** Every tenant-owned row carries tenant_id. Row-level security filters on it (migration 0001). */
export const tenantId = () => uuid("tenant_id").notNull();

export const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" })
    .notNull()
    .default(sql`now()`);

export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .default(sql`now()`)
    .$onUpdateFn(() => new Date());

export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
