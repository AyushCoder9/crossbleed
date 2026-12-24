import { parseArgs } from "node:util";
import { approve, makeTest, replay, run, strength, update, wager } from "./commands.ts";
import { ConfigError } from "./config.ts";
import { HarnessError } from "./harness.ts";
import { init } from "./init.ts";
import { VERSION } from "./version.ts";

const HELP = `crossbleed: finds leaks between customers in every code change

  init [database]         read your development database and write crossbleed.yml
  run                     test the app; exit code 1 if a new path is open
  replay <id>             repeat one finding, and check that owners still get in
  approve <id> "reason"   accept one opening in crossbleed.lock (--until 2027-03-01)
  adopt                   accept everything open today for 60 days
  update                  add new facts about people's own data to the lock file
  test <id>               print a regression test (--kind vitest or pytest)
  strength                switch off safety rules one at a time; see what is missed
  wager                   test AI answers with many rounds; meant for a nightly run
  mcp                     serve these checks to a coding agent over MCP

  --config <file>  --lock <file>  --json  --quiet`;

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: "string" },
      lock: { type: "string" },
      json: { type: "boolean" },
      quiet: { type: "boolean" },
      until: { type: "string" },
      kind: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  const [command, a, b] = positionals;
  const need = (what: string) => {
    if (!a) throw new HarnessError(`Say which one: crossbleed ${command} ${what}`);
    return a;
  };
  if (values.version || values.help || !command) {
    console.log(values.version ? VERSION : HELP);
    return 0;
  }
  switch (command) {
    case "init":
      return init(a);
    case "run":
      return run(values);
    case "replay":
      return replay(need("<id>"), values);
    case "approve":
      return approve(need('<id> "reason"'), b, values);
    case "adopt":
      return update(values, a ?? "accepted when Crossbleed was added");
    case "update":
      return update(values);
    case "test":
      return makeTest(need("<id>"), values);
    case "strength":
      return strength(values);
    case "wager":
      return wager(values);
    case "mcp":
      return (await import("./mcp.ts")).serve(values);
    default:
      console.error(`crossbleed has no command called ${command}.\n\n${HELP}`);
      return 2;
  }
}
// Exit codes: 0 closed, 1 open, 2 the check could not run. A check that could not run never looks like a pass.
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: Error) => {
    console.error(
      e instanceof HarnessError ||
        e instanceof ConfigError ||
        (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")
        ? e.message
        : e.stack,
    );
    process.exitCode = 2;
  },
);
