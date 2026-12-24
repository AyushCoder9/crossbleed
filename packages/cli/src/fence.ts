import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { userInfo } from "node:os";

/** Runs the app so that it can reach this computer and nothing else. A test must never email or bill a real person. */
export interface Fence {
  on: boolean;
  /** What to tell the user */
  note: string;
  wrap(command: string): { file: string; args: string[] };
  /** Ends everything the app started, including what left its process group */
  stop(): void;
}
const plain = (command: string) =>
  process.platform === "win32"
    ? { file: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", command] }
    : { file: "/bin/sh", args: ["-c", command] };
const off = (note: string): Fence => ({ on: false, note, wrap: plain, stop: () => {} });

const MAC =
  '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))';

export async function buildFence(command: string, network: "local" | "open", hosts: string[]): Promise<Fence> {
  if (network === "open") return off("not blocked: network is set to open");
  if (/\bdocker\b|\bpodman\b/.test(command)) return off("not blocked: the app runs in a container of its own");
  if (process.platform === "darwin") {
    if (hosts.length)
      return off("not blocked: macOS cannot allow single hosts, so allow_network switches the block off");
    const wrap = (c: string) => ({ file: "/usr/bin/sandbox-exec", args: ["-p", MAC, "/bin/sh", "-c", c] });
    const t = wrap("true");
    return spawnSync(t.file, t.args).status === 0
      ? { on: true, note: "blocked, except to this computer", wrap, stop: () => {} }
      : off("not blocked: this Mac refused the sandbox");
  }
  if (process.platform === "linux") {
    const allowed: string[] = [];
    for (const h of hosts) allowed.push(...(isIP(h) ? [h] : (await lookup(h, { all: true })).map((a) => a.address)));
    const { uid, gid } = userInfo();
    const root = uid === 0;
    // a cgroup rule in the kernel. The app keeps its own user and environment; only making the rule needs root.
    const as = (file: string, args: string[]) =>
      root ? { file, args } : { file: "sudo", args: ["-n", "--preserve-env", file, ...args] };
    const unit = `crossbleed-${randomBytes(5).toString("hex")}`;
    const scope = (name: string, c: string) =>
      as("systemd-run", [
        "--scope",
        `--unit=${name}`,
        "--quiet",
        "--collect",
        ...(root ? [] : [`--uid=${uid}`, `--gid=${gid}`]),
        "-p",
        "IPAddressDeny=any",
        "-p",
        "TimeoutStopSec=5",
        "-p",
        "IPAddressAllow=localhost",
        ...allowed.flatMap((a) => ["-p", `IPAddressAllow=${a}`]),
        "--",
        "/usr/bin/env",
        `PATH=${process.env.PATH ?? ""}`,
        `HOME=${process.env.HOME ?? ""}`,
        "/bin/sh",
        "-c",
        c,
      ]);
    // believe it only after seeing it hold: 192.0.2.1 is reserved, so a refusal comes from the rule and not the network
    const probe = scope(
      `${unit}-probe`,
      `${JSON.stringify(process.execPath)} -e 'const s=require("dgram").createSocket("udp4");s.send("x",9,"192.0.2.1",e=>{process.exit(e?0:3)})'`,
    );
    if (spawnSync(probe.file, probe.args, { timeout: 10_000 }).status !== 0)
      return off("not blocked: that needs systemd and passwordless sudo, as on GitHub's runners");
    return {
      on: true,
      note: `blocked, except to this computer${hosts.length ? ` and ${hosts.join(", ")}` : ""}`,
      wrap: (c) => scope(unit, c),
      stop: () => {
        const end = as("systemctl", ["stop", `${unit}.scope`]);
        spawnSync(end.file, end.args, { timeout: 15_000 });
      },
    };
  }
  return off("not blocked: not supported on this system");
}
