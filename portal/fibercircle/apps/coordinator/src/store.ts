import { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";
import {
  type Circle,
  type TimelineEvent,
  type Wallet,
  requireApi,
} from "./model.js";

export interface Challenge extends Wallet {
  message: string;
  expiresAt: number;
}

export class Store {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS circles (
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, invite TEXT UNIQUE,
        chain_id TEXT UNIQUE, active INTEGER NOT NULL, data BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS directory (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        circle TEXT UNIQUE NOT NULL REFERENCES circles(id),
        summary BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, circle TEXT NOT NULL REFERENCES circles(id), data BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_circle ON events(circle, id);
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, data BLOB NOT NULL
      );
    `);
  }

  #transaction(write: () => void): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      write();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  circle(id: string): Circle | null {
    const row = this.#db
      .prepare("SELECT data FROM circles WHERE id = ?")
      .get(id);
    return row ? (deserialize(row.data as Uint8Array) as Circle) : null;
  }

  invite(token: string): Circle | null {
    const row = this.#db
      .prepare("SELECT data FROM circles WHERE invite = ?")
      .get(token);
    return row ? (deserialize(row.data as Uint8Array) as Circle) : null;
  }

  directory(before: number) {
    const rows = this.#db
      .prepare(
        "SELECT seq, summary FROM directory WHERE seq < ? ORDER BY seq DESC LIMIT 13",
      )
      .all(before);
    return {
      items: rows
        .slice(0, 12)
        .map((row) => deserialize(row.summary as Uint8Array)),
      next: rows.length > 12 ? Number(rows[11]!.seq) : null,
    };
  }

  listing(id: string) {
    const row = this.#db
      .prepare("SELECT summary FROM directory WHERE circle = ?")
      .get(id);
    requireApi(row, 404, "Public circle not found");
    return deserialize(row.summary as Uint8Array);
  }

  activeCircles(): string[] {
    return this.#db
      .prepare("SELECT id FROM circles WHERE active = 1")
      .all()
      .map((row) => String(row.id));
  }

  save(circle: Circle, events: readonly TimelineEvent[]): void {
    const revision = circle.revision;
    const next = { ...circle, revision: revision + 1 };
    const active = Number(next.state.status === "active");
    this.#transaction(() => {
      const prior =
        next.chainId &&
        this.#db
          .prepare("SELECT id FROM circles WHERE chain_id = ?")
          .get(next.chainId);
      requireApi(
        !prior || prior.id === next.id,
        409,
        "This chain ID is already attached",
      );
      if (revision === 0) {
        this.#db
          .prepare("INSERT INTO circles VALUES (?, ?, ?, ?, ?, ?)")
          .run(
            next.id,
            next.revision,
            next.invite,
            next.chainId,
            active,
            serialize(next),
          );
      } else {
        const update = this.#db
          .prepare(
            `
          UPDATE circles SET revision = ?, invite = ?, chain_id = ?, active = ?, data = ?
          WHERE id = ? AND revision = ?
        `,
          )
          .run(
            next.revision,
            next.invite,
            next.chainId,
            active,
            serialize(next),
            next.id,
            revision,
          );
        requireApi(
          update.changes === 1,
          409,
          "The circle changed. Refresh and try again.",
        );
      }
      // Materialize only public terms, never membership records, invite tokens or proofs.
      if (next.listed) {
        const id = next.id;
        const summary = listingSummary(next);
        this.#db
          .prepare(
            "INSERT INTO directory(circle,summary) VALUES (?,?) ON CONFLICT(circle) DO UPDATE SET summary = excluded.summary",
          )
          .run(id, serialize(summary));
      } else {
        this.#db.prepare("DELETE FROM directory WHERE circle = ?").run(next.id);
      }
      const append = this.#db.prepare(
        "INSERT INTO events(circle, data) VALUES (?, ?)",
      );
      for (const event of events) append.run(next.id, serialize(event));
    });
    circle.revision = next.revision;
  }

  history(id: string, after: number, limit: number) {
    return this.#db
      .prepare(
        "SELECT id, data FROM events WHERE circle = ? AND id > ? ORDER BY id LIMIT ?",
      )
      .all(id, after, limit)
      .map((row) => ({
        id: Number(row.id),
        ...(deserialize(row.data as Uint8Array) as TimelineEvent),
      }));
  }

  challenge(id: string, now: number): Challenge | null {
    const row = this.#db
      .prepare("SELECT data FROM challenges WHERE id = ? AND expires > ?")
      .get(id, now);
    return row ? (deserialize(row.data as Uint8Array) as Challenge) : null;
  }

  addChallenge(id: string, value: Challenge, now: number): void {
    this.#db.prepare("DELETE FROM challenges WHERE expires <= ?").run(now);
    this.#db
      .prepare("INSERT INTO challenges VALUES (?, ?, ?)")
      .run(id, value.expiresAt, serialize(value));
  }

  openSession(
    challenge: string,
    digest: string,
    wallet: Wallet,
    now: number,
    expiresAt: number,
  ): void {
    this.#transaction(() => {
      const used = this.#db
        .prepare("DELETE FROM challenges WHERE id = ? AND expires > ?")
        .run(challenge, now);
      requireApi(used.changes === 1, 401, "Challenge expired or already used");
      this.#db.prepare("DELETE FROM sessions WHERE expires <= ?").run(now);
      this.#db
        .prepare("INSERT INTO sessions VALUES (?, ?, ?)")
        .run(digest, expiresAt, serialize(wallet));
    });
  }

  session(digest: string, now: number): Wallet | null {
    const row = this.#db
      .prepare("SELECT data FROM sessions WHERE digest = ? AND expires > ?")
      .get(digest, now);
    return row ? (deserialize(row.data as Uint8Array) as Wallet) : null;
  }

  close(): void {
    this.#db.close();
  }
}

export function listingSummary(next: Circle) {
  const { id, name, asset, period, organiser, state, applicants } = next;
  const summary = {
    id,
    name,
    asset,
    period,
    organiser: { address: organiser.address },
    params: state.params,
    status: state.status,
    approved: applicants.filter((item) => item.decision === "approved").length,
  };
  return summary;
}
export type Repository = {
  [K in keyof Store]: (
    ...args: Parameters<Store[K]>
  ) => ReturnType<Store[K]> | Promise<ReturnType<Store[K]>>;
};
