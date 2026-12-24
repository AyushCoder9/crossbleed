import { encodeMark } from "@crossbleed/core";
import Link from "next/link";
import { Scroll } from "@/ui/scroll";
import { ShopShape } from "@/ui/shape";

const MARK = encodeMark(2, 7);
const COUNT = new Intl.NumberFormat("en-IN");

function Hero() {
  return (
    <div className="hero">
      <h1>
        <span className="c-harbour">One of these customers</span> is seeing{" "}
        <span className="c-juniper">someone else’s data.</span>
      </h1>
      <div className="side">
        <p>
          Crossbleed tests every code change for leaks between customers. It names whose data got out, which field, and
          where.
        </p>
        <div className="row">
          <Link className="btn" href="/demo">
            Find the leak
          </Link>
          <a className="btn ghost" href="#planting">
            How it works
          </a>
        </div>
      </div>
    </div>
  );
}
const Planting = () => (
  <div className="copy">
    <h2>Every company gets its own dye.</h2>
    <p>
      Crossbleed fills a test copy of your app with made-up companies. Each value looks random, but its letters hold who
      it belongs to and which column it came from.
    </p>
    <div className="readout">
      <span className="markline c2 glowtext">{MARK}</span>
      <div>
        <span className="quiet">whose</span>
        <span className="row" style={{ gap: ".5rem" }}>
          <ShopShape id={2} /> Juniper Books
        </span>
      </div>
      <div>
        <span className="quiet">which column</span>
        <span>customer.email</span>
      </div>
    </div>
  </div>
);
const Pipe = () => (
  <div className="copy right">
    <h2>A copied value names its owner.</h2>
    <p>Someone at Harbour Cycles opened a receipt. The page loaded, the status was 200, and every test passed.</p>
    <div className="readout">
      <div>
        <span>GET /receipts/207</span>
        <span>200 OK</span>
      </div>
      <div style={{ overflowWrap: "anywhere" }}>
        <span className="c2 glowtext">"{MARK}@example.com"</span>
      </div>
      <div>
        <span className="quiet">signed in as</span>
        <span className="row" style={{ gap: ".5rem" }}>
          <ShopShape id={3} /> Harbour Cycles
        </span>
      </div>
      <div>
        <span className="quiet">data belongs to</span>
        <span className="row" style={{ gap: ".5rem" }}>
          <ShopShape id={2} /> Juniper Books
        </span>
      </div>
    </div>
  </div>
);
const Swap = () => (
  <div className="copy">
    <h2>Some leaks never show the value.</h2>
    <p>
      A total, a count or a sort order can leak without a single copied name. So Crossbleed changes everybody else’s
      data and looks at your page again. If it moves, it was using theirs.
    </p>
    <div className="readout">
      <div>
        <span className="quiet">Harbour’s “sales today”</span>
      </div>
      <div className="big">
        <span>₹48,210</span>
        <span aria-hidden="true">→</span>
        <span className="c2 glowtext">₹71,945</span>
      </div>
      <div>
        <span className="quiet">changed at Harbour</span>
        <span>nothing</span>
      </div>
      <div>
        <span className="quiet">changed at Juniper</span>
        <span>3 receipts</span>
      </div>
    </div>
  </div>
);
const Gauge = () => (
  <div className="copy right">
    <h2>The reply says no. The database says yes.</h2>
    <p>
      An app can answer “forbidden” after it has already saved the edit. Crossbleed ignores the reply and reads what the
      database recorded.
    </p>
    <div className="readout">
      <div>
        <span>PATCH /receipts, 3 ids</span>
        <span>403 Forbidden</span>
      </div>
      <div>
        <span className="quiet">rows changed</span>
        <span className="c2 glowtext">3, all Juniper’s</span>
      </div>
    </div>
  </div>
);
const Rush = () => (
  <div className="copy">
    <h2 className="press">Some leaks need a crowd.</h2>
    <p>
      The same app, the same data and the same requests. One customer at a time, nothing is wrong. Fifty at once, they
      start getting each other’s pages.
    </p>
    <div className="readout">
      <div>
        <span className="quiet">one at a time</span>
        <span className="big">0 of {COUNT.format(2000)}</span>
      </div>
      <div>
        <span className="quiet">50 at once</span>
        <span className="big c2 glowtext">
          <span data-rush-count>{COUNT.format(17441)}</span> of {COUNT.format(20000)}
        </span>
      </div>
    </div>
    <p className="quiet" style={{ fontSize: ".92rem" }}>
      Measured on Postgres 18, with a common connection-pool mistake. The corrected code leaked 0 of 20,000.
    </p>
  </div>
);
const Blueprint = () => (
  <div className="lockfile">
    <div className="head">
      <h2>Who can see what, written down.</h2>
      <p>
        Each fact is one line in your repo. When a pull request opens a new path between customers, the check stops it
        until someone approves that line.
      </p>
    </div>
    <Scroll className="lock" label="Lock file with one new line that is not approved">
      {
        "  signed out  other company  read  product.name    GET   /products\n  member      own company    read  customer.email  GET   /receipts/:id\n"
      }
      <ins>{"+ member      other company  read  customer.email  GET   /receipts/:id   not approved"}</ins>
      {"  member      own company    edit  receipt.note    PATCH /receipts/:id"}
    </Scroll>
  </div>
);
const Closed = () => (
  <div className="copy right">
    <h2>Fix it, and it stays closed.</h2>
    <p>
      A fix has to pass both ways: the stranger is shut out and the owner still gets in. After that, the check runs on
      every change.
    </p>
    <p>
      The demo runs a real database and the real checks inside your browser. Break the sample app and see if you can
      sneak a leak past it.
    </p>
    <div className="row">
      <Link className="btn" href="/demo">
        Open the demo
      </Link>
      <Link className="btn ghost" href="/docs#start">
        Install it
      </Link>
    </div>
  </div>
);

export const SCENES = [
  {
    id: "daylight",
    Copy: Hero,
    describe:
      "Five glass vessels of clear water, joined by pipes. Under an ultraviolet lamp each one glows in its own colour, and pink from the second is rising inside the third.",
  },
  {
    id: "planting",
    Copy: Planting,
    describe: "Dye spreads down through each vessel. Twelve glowing letters circle the second one.",
  },
  {
    id: "pipe",
    Copy: Pipe,
    describe:
      "A close view of an open valve. The letters travel through the pipe with the pink dye into the green vessel.",
  },
  {
    id: "swap",
    Copy: Swap,
    describe: "The valve is shut. The second vessel changes colour, and the water level in the third one rises.",
  },
  {
    id: "gauge",
    Copy: Gauge,
    describe: "The valve looks shut, but the needle on its gauge climbs from zero to more than three rows changed.",
  },
  { id: "rush", Copy: Rush, describe: "All four valves flutter and every vessel takes in its neighbour's colour." },
  {
    id: "blueprint",
    Copy: Blueprint,
    describe: "The glass turns into a line drawing of the vessels, pipes and valves.",
  },
  {
    id: "closed",
    Copy: Closed,
    describe: "Every valve is shut, the water is clear again and a holographic seal turns in the light.",
  },
];
