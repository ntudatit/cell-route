import { Pool, type PoolClient } from "pg";
import { serialize, deserialize } from "node:v8";
import {
  requireApi,
  type Circle,
  type TimelineEvent,
  type Wallet,
} from "./model.js";
import { listingSummary, type Challenge, type Repository } from "./store.js";

export class PostgresStore implements Repository {
  private constructor(private readonly pool: Pool) {}
  static async open(url: string) {
    const db = new URL(url);
    if (!["postgres:", "postgresql:"].includes(db.protocol))
      throw Error("Expected PostgreSQL URL");
    const pool = new Pool({
      host: db.hostname,
      port: Number(db.port || 5432),
      database: decodeURIComponent(db.pathname.slice(1)),
      user: decodeURIComponent(db.username),
      password: decodeURIComponent(db.password),
      ssl: { rejectUnauthorized: true },
      enableChannelBinding: true,
      max: 5,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 15000,
    });
    pool.on("error", () => console.error("Idle PostgreSQL connection failed"));
    const store = new PostgresStore(pool);
    try {
      await store.transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(849350301)");
        await client.query(`
 CREATE SCHEMA IF NOT EXISTS fibercircle;
 CREATE TABLE IF NOT EXISTS fibercircle.circles(id text PRIMARY KEY, revision int NOT NULL, invite text UNIQUE, chain_id text UNIQUE, active boolean NOT NULL, data bytea NOT NULL);
 CREATE TABLE IF NOT EXISTS fibercircle.directory(seq bigserial PRIMARY KEY,circle text UNIQUE NOT NULL REFERENCES fibercircle.circles(id),summary bytea NOT NULL);
 CREATE TABLE IF NOT EXISTS fibercircle.events(id bigserial PRIMARY KEY,circle text NOT NULL REFERENCES fibercircle.circles(id),data bytea NOT NULL);
 CREATE INDEX IF NOT EXISTS events_circle ON fibercircle.events(circle,id);
 CREATE TABLE IF NOT EXISTS fibercircle.challenges(id text PRIMARY KEY,expires bigint NOT NULL,data bytea NOT NULL);
 CREATE TABLE IF NOT EXISTS fibercircle.sessions(digest text PRIMARY KEY,expires bigint NOT NULL,data bytea NOT NULL);
 `);
      });
      return store;
    } catch (err) {
      await pool.end();
      throw err;
    }
  }
  private async transaction(fn: (client: PoolClient) => Promise<void>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await fn(client);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      requireApi(
        (err as { code?: string }).code !== "23505",
        409,
        "Duplicate circle, invite or chain ID",
      );
      throw err;
    } finally {
      client.release();
    }
  }
  private async first<T>(
    sql: string,
    params: (number | string)[],
  ): Promise<T | null> {
    const result = await this.pool.query(sql, params);
    return result.rows.length ? (deserialize(result.rows[0].data) as T) : null;
  }
  circle(id: string) {
    return this.first<Circle>(
      "SELECT data FROM fibercircle.circles WHERE id=$1",
      [id],
    );
  }
  invite(token: string) {
    return this.first<Circle>(
      "SELECT data FROM fibercircle.circles WHERE invite=$1",
      [token],
    );
  }
  async directory(before: number) {
    const { rows } = await this.pool.query(
      "SELECT seq,summary FROM fibercircle.directory WHERE seq<$1 ORDER BY seq DESC LIMIT 13",
      [before],
    );
    return {
      items: rows.slice(0, 12).map((row) => deserialize(row.summary)),
      next: rows.length > 12 ? Number(rows[11].seq) : null,
    };
  }
  async listing(id: string) {
    const result = await this.first<ReturnType<typeof listingSummary>>(
      "SELECT summary AS data FROM fibercircle.directory WHERE circle=$1",
      [id],
    );
    requireApi(result, 404, "Public circle not found");
    return result;
  }
  async activeCircles() {
    return (
      await this.pool.query("SELECT id FROM fibercircle.circles WHERE active")
    ).rows.map((row) => String(row.id));
  }
  async save(circle: Circle, events: readonly TimelineEvent[]) {
    const next = { ...circle, revision: circle.revision + 1 };
    await this.transaction(async (client) => {
      const values = [
        next.id,
        next.revision,
        next.invite,
        next.chainId,
        next.state.status === "active",
        serialize(next),
      ];
      const result =
        circle.revision === 0
          ? await client.query(
              "INSERT INTO fibercircle.circles (id,revision,invite,chain_id,active,data) VALUES ($1,$2,$3,$4,$5,$6)",
              values,
            )
          : await client.query(
              "UPDATE fibercircle.circles SET revision=$2,invite=$3,chain_id=$4,active=$5,data=$6 WHERE id=$1 AND revision=$7",
              [...values, circle.revision],
            );
      requireApi(
        result.rowCount === 1,
        409,
        "The circle changed. Refresh and try again.",
      );
      if (next.listed)
        await client.query(
          "INSERT INTO fibercircle.directory(circle,summary) VALUES ($1,$2) ON CONFLICT(circle) DO UPDATE SET summary=excluded.summary",
          [next.id, serialize(listingSummary(next))],
        );
      else
        await client.query(
          "DELETE FROM fibercircle.directory WHERE circle=$1",
          [next.id],
        );
      for (const event of events)
        await client.query(
          "INSERT INTO fibercircle.events(circle,data) VALUES ($1,$2)",
          [next.id, serialize(event)],
        );
    });
    circle.revision = next.revision;
  }
  async history(id: string, after: number, limit: number) {
    const { rows } = await this.pool.query(
      "SELECT id,data FROM fibercircle.events WHERE circle=$1 AND id>$2 ORDER BY id LIMIT $3",
      [id, after, limit],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      ...(deserialize(row.data) as TimelineEvent),
    }));
  }
  challenge(id: string, now: number) {
    return this.first<Challenge>(
      "SELECT data FROM fibercircle.challenges WHERE id=$1 AND expires>$2",
      [id, now],
    );
  }
  async addChallenge(id: string, value: Challenge, now: number) {
    await this.pool.query(
      "DELETE FROM fibercircle.challenges WHERE expires<=$1",
      [now],
    );
    await this.pool.query(
      "INSERT INTO fibercircle.challenges VALUES ($1,$2,$3)",
      [id, value.expiresAt, serialize(value)],
    );
  }
  async openSession(
    challenge: string,
    digest: string,
    wallet: Wallet,
    now: number,
    expiresAt: number,
  ) {
    await this.transaction(async (client) => {
      const used = await client.query(
        "DELETE FROM fibercircle.challenges WHERE id=$1 AND expires>$2",
        [challenge, now],
      );
      requireApi(used.rowCount === 1, 401, "Challenge expired or already used");
      await client.query("DELETE FROM fibercircle.sessions WHERE expires<=$1", [
        now,
      ]);
      await client.query("INSERT INTO fibercircle.sessions VALUES ($1,$2,$3)", [
        digest,
        expiresAt,
        serialize(wallet),
      ]);
    });
  }
  session(digest: string, now: number) {
    return this.first<Wallet>(
      "SELECT data FROM fibercircle.sessions WHERE digest=$1 AND expires>$2",
      [digest, now],
    );
  }
  close() {
    return this.pool.end();
  }
}
