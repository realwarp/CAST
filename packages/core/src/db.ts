/**
 * Minimal SQLite adapter that works under both Bun (`bun:sqlite`) and Node
 * (`node:sqlite`, available since Node 22.5). CAST is Node-compatible by decision
 * (docs/DECISIONS.md D2), so we detect the runtime instead of committing to one.
 *
 * We only need a small, synchronous subset: exec/run/query/all. Keeping the surface tiny
 * means the domain code above never touches a driver directly.
 */

export interface SqlRow {
  [key: string]: unknown;
}

export interface SqlDb {
  exec(sql: string): void;
  run(sql: string, params?: unknown[]): void;
  all<T = SqlRow>(sql: string, params?: unknown[]): T[];
  get<T = SqlRow>(sql: string, params?: unknown[]): T | undefined;
  close(): void;
}

type BunStatement = {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown;
};
type BunDatabase = {
  exec(sql: string): void;
  prepare(sql: string): BunStatement;
  close(): void;
  run(sql: string, params?: unknown[]): unknown;
  query(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown };
};

class BunSqlDb implements SqlDb {
  constructor(private db: BunDatabase) {}
  exec(sql: string): void {
    this.db.exec(sql);
  }
  run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params);
  }
  all<T>(sql: string, params: unknown[] = []): T[] {
    return this.db.query(sql).all(...params) as T[];
  }
  get<T>(sql: string, params: unknown[] = []): T | undefined {
    return this.db.query(sql).get(...params) as T | undefined;
  }
  close(): void {
    this.db.close();
  }
}

class NodeSqlDb implements SqlDb {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any) {}
  exec(sql: string): void {
    this.db.exec(sql);
  }
  run(sql: string, params: unknown[] = []): void {
    this.db.prepare(sql).run(...(params as never[]));
  }
  all<T>(sql: string, params: unknown[] = []): T[] {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  get<T>(sql: string, params: unknown[] = []): T | undefined {
    return this.db.prepare(sql).get(...(params as never[])) as T | undefined;
  }
  close(): void {
    this.db.close();
  }
}

/** Open a SQLite database. `path` may be ':memory:' for tests. */
export async function openSql(path: string): Promise<SqlDb> {
  // Prefer Bun's driver when running under Bun.
  if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
    const mod = (await import("bun:sqlite")) as unknown as {
      Database: new (p: string) => BunDatabase;
    };
    const db = new mod.Database(path);
    return new BunSqlDb(db);
  }

  // Node built-in SQLite (node:sqlite).
  const mod = (await import("node:sqlite")) as unknown as {
    DatabaseSync: new (p: string, opts?: unknown) => unknown;
  };
  const db = new mod.DatabaseSync(path);
  return new NodeSqlDb(db);
}
