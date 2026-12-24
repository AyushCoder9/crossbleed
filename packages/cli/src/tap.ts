import net from "node:net";
import type { Tap } from "@crossbleed/core";

/**
 * Stands between the app and Postgres, passes the traffic on, and reads a copy.
 * It sees which rows the app was handed and the SQL that asked for them. For the strength test it can also swap one query
 * for a weakened version on its way to the database.
 */
export class PostgresTap implements Tap {
  private readonly server: net.Server;
  private readonly open = new Set<net.Socket>();
  private handed: { sql: string; rows: string }[] = [];
  private named = false;
  /** Every distinct query seen so far. */
  readonly queries = new Set<string>();
  /** Forced overlap: every answer waits this long, so requests from different customers are in flight together. */
  holdMs = 0;
  private change: ((sql: string) => string) | null = null;

  constructor(private readonly target: { host: string; port: number }) {
    this.server = net.createServer((client) => this.join(client));
  }
  async listen(): Promise<number> {
    await new Promise<void>((ok, no) => this.server.once("error", no).listen(0, "127.0.0.1", ok));
    return (this.server.address() as net.AddressInfo).port;
  }
  close() {
    this.server.close();
    for (const s of this.open) s.destroy();
  }
  take() {
    const h = this.handed;
    this.handed = [];
    return h;
  }
  /** Prepared statements outlive a change, so connections that hold any are closed and the app opens new ones. */
  rewrite(change: ((sql: string) => string) | null) {
    this.change = change;
    if (this.named) for (const s of this.open) s.destroy();
  }

  private join(client: net.Socket) {
    const db = net.connect(this.target);
    client.setNoDelay(true);
    db.setNoDelay(true);
    this.open.add(client);
    const statements = new Map<string, string>();
    const portals = new Map<string, string>();
    const running: string[] = [];
    let current: { sql: string; rows: string } | null = null;
    let askedForTls = false;
    let blind = false; // encrypted traffic is passed on unread
    const note = (sql: string) => {
      const flat = sql.replace(/\s+/g, " ").trim();
      if (flat && this.queries.size < 5000) this.queries.add(sql);
      return flat;
    };
    const textAt = (b: Buffer, from: number): [string, number] => {
      const end = b.indexOf(0, from);
      return [b.toString("utf8", from, end), end + 1];
    };

    const up = new Frames(true, (type, body, raw) => {
      let send = raw;
      if (type === "tls") askedForTls = true;
      else if (type === "Q") {
        const [sql] = textAt(body, 0);
        running.push(note(sql));
        const next = this.change?.(sql) ?? sql;
        if (next !== sql) send = frame("Q", Buffer.from(`${next}\0`));
      } else if (type === "P") {
        const [name, at] = textAt(body, 0);
        const [sql, end] = textAt(body, at);
        if (name) this.named = true;
        statements.set(name, note(sql));
        const next = this.change?.(sql) ?? sql;
        if (next !== sql) send = frame("P", Buffer.concat([Buffer.from(`${name}\0${next}\0`), body.subarray(end)]));
      } else if (type === "B") {
        const [portal, at] = textAt(body, 0);
        portals.set(portal, statements.get(textAt(body, at)[0]) ?? "");
      } else if (type === "E") running.push(portals.get(textAt(body, 0)[0]) ?? "");
      db.write(send);
    });
    const down = new Frames(false, (type, b) => {
      if (type === "D") {
        current ??= { sql: running[0] ?? "", rows: "" };
        if (current.rows.length > 2_000_000) return;
        let at = 2;
        for (let n = b.readUInt16BE(0); n > 0; n--) {
          const size = b.readInt32BE(at);
          at += 4;
          if (size <= 0) continue;
          current.rows += `${b.toString("utf8", at, at + size)}\n`;
          at += size;
        }
      } else if (type === "C" || type === "I" || type === "s") {
        const sql = running.shift() ?? "";
        if (sql && this.handed.length < 20_000) this.handed.push(current ?? { sql, rows: "" });
        current = null;
      } else if (type === "E") {
        running.length = 0;
        current = null;
      }
    });
    client.on("data", (d: Buffer) => {
      if (blind) db.write(d);
      else up.push(d);
    });
    db.on("data", (d: Buffer) => {
      if (askedForTls && !blind && d.length === 1) {
        askedForTls = false;
        if (d[0] === 83) blind = true;
      } else if (!blind) down.push(d);
      if (this.holdMs) setTimeout(() => client.writable && client.write(d), this.holdMs);
      else client.write(d);
    });
    for (const [a, b] of [
      [client, db],
      [db, client],
    ] as const) {
      a.on("error", () => b.destroy());
      a.on("close", () => {
        this.open.delete(client);
        b.end();
      });
    }
  }
}

const frame = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type, 0, "latin1");
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};

/** Cuts the byte stream into Postgres messages. */
class Frames {
  private rest: Buffer = Buffer.alloc(0);
  constructor(
    private startup: boolean,
    private readonly on: (type: string, body: Buffer, raw: Buffer) => void,
  ) {}
  push(data: Buffer) {
    this.rest = this.rest.length ? Buffer.concat([this.rest, data]) : data;
    for (;;) {
      const head = this.startup ? 0 : 1;
      if (this.rest.length < head + 4) return;
      const size = this.rest.readInt32BE(head) + head;
      if (this.rest.length < size) return;
      const raw = this.rest.subarray(0, size);
      this.rest = this.rest.subarray(size);
      if (this.startup) {
        const code = raw.length >= 8 ? raw.readInt32BE(4) : 0;
        const asksTls = code === 80877103 || code === 80877104; // the real start-up message follows
        if (!asksTls) this.startup = false;
        this.on(asksTls ? "tls" : "startup", raw, raw);
      } else this.on(String.fromCharCode(raw[0]), raw.subarray(5), raw);
    }
  }
}
