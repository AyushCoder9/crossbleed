import http from "node:http";
import net from "node:net";
import type { Outbox, Sent } from "@crossbleed/core";

/** Stand-in mail and webhook servers. Point the app at them in its test settings and nothing real is ever sent. */
export class Catcher implements Outbox {
  private sent: Sent[] = [];
  private readonly servers: (http.Server | net.Server)[] = [];
  static async open(ports: { smtp?: number; http?: number }): Promise<Catcher | null> {
    if (!ports.smtp && !ports.http) return null;
    const c = new Catcher();
    if (ports.http)
      await c.listen(
        http.createServer(async (req, res) => {
          let body = "";
          for await (const p of req) if (body.length < 2_000_000) body += p;
          c.sent.push({ to: `webhook: ${req.method} ${req.url}`, body: `${req.url}\n${body}` });
          res.writeHead(200, { "content-type": "application/json" }).end("{}");
        }),
        ports.http,
      );
    if (ports.smtp)
      await c.listen(
        net.createServer((s) => c.mail(s)),
        ports.smtp,
      );
    return c;
  }
  private async listen(s: http.Server | net.Server, port: number) {
    await new Promise<void>((ok, no) => s.once("error", no).listen(port, "127.0.0.1", ok));
    this.servers.push(s);
  }
  take() {
    const s = this.sent;
    this.sent = [];
    return s;
  }
  close() {
    for (const s of this.servers) s.close();
  }
  /** Just enough SMTP to accept a message. */
  private mail(s: net.Socket) {
    let buffer = "";
    let to = "";
    let reading = false;
    const say = (t: string) => s.write(`${t}\r\n`);
    s.on("error", () => {});
    say("220 crossbleed");
    s.on("data", (d) => {
      buffer += d.toString("latin1");
      for (;;) {
        if (reading) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          // soft line breaks could cut a mark in two
          this.sent.push({ to: `email: ${to}`, body: buffer.slice(0, end).replace(/=\r\n/g, "") });
          buffer = buffer.slice(end + 5);
          reading = false;
          say("250 ok");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "RCPT") to = /<([^>]*)>/.exec(line)?.[1] ?? line;
        if (verb === "DATA") {
          reading = true;
          say("354 go ahead");
        } else if (verb === "QUIT") {
          say("221 bye");
          s.end();
        } else if (verb === "AUTH") say("235 ok");
        else say("250 ok");
      }
    });
  }
}
