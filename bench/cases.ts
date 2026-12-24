import type { Route } from "@crossbleed/core";

/** Every case is one page, written twice. `broken` leaks between shops and `fixed` does not. */
export interface Case {
  group: string;
  name: string;
  route: Route;
  broken: string;
  fixed: string;
}
const id = { id: "receipts.id" };
const c = (
  group: string,
  name: string,
  method: string,
  path: string,
  broken: string,
  fixed: string,
  more: Partial<Route> = {},
): Case => ({ group, name, route: { method, path, ids: path.includes(":id") ? id : {}, ...more }, broken, fixed });
/** A query with and without its shop condition. $S marks the condition. */
const q = (sql: string, on: boolean, column = "shop_id", at = 1) =>
  sql.replace("$S", on ? `${column} = $${at}` : `$${at}::int is not null`);
const both = (make: (on: boolean) => string): [string, string] => [make(false), make(true)];

export const CASES: Case[] = [
  c(
    "missing condition",
    "record by id",
    "GET",
    "/a1/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select id, note from receipts where id = $2 and $S", on)}", [me.shop_id, req.params.id]); return r ?? fail(404);`,
    ),
  ),
  c(
    "missing condition",
    "whole list",
    "GET",
    "/a2",
    ...both(
      (on) => `return q("${q("select id, name, email from customers where $S order by id", on)}", [me.shop_id]);`,
    ),
  ),
  c(
    "missing condition",
    "joined table",
    "GET",
    "/a3",
    ...both(
      (on) =>
        `return q("${q("select r.id, c.name from receipts r join customers c on c.id = r.customer_id where $S order by r.id", on, "r.shop_id")}", [me.shop_id]);`,
    ),
  ),
  c(
    "missing condition",
    "or without brackets",
    "GET",
    "/a4",
    `return q("select id, note from receipts where shop_id = $1 and refunded or amount > 0 order by id", [me.shop_id]);`,
    `return q("select id, note from receipts where shop_id = $1 and (refunded or amount > 0) order by id", [me.shop_id]);`,
  ),
  c(
    "missing condition",
    "signed-out page",
    "GET",
    "/a5/:id",
    `const [r] = await q("select card from receipts where id = $1", [req.params.id]); return r ? { end: r.card.slice(-6) } : fail(404);`,
    `const [r] = await q("select card from receipts where id = $1 and shop_id = $2", [req.params.id, me.shop_id]); return r ? { end: r.card.slice(-6) } : fail(404);`,
  ),

  c(
    "id in the body",
    "attach a customer",
    "POST",
    "/b1",
    ...both(
      (on) =>
        `const [k] = await q("${q("select id from customers where id = $2 and $S", on)}", [me.shop_id, req.body.customer_id]); if (!k) fail(404); const [r] = await q("insert into receipts (shop_id, customer_id, amount, card, note, refunded) values ($1, $2, 5, '4111111111111111', 'x', false) returning id", [me.shop_id, k.id]); return r;`,
    ),
    { body: { customer_id: "customers.id" } },
  ),
  c(
    "id in the body",
    "batch edit",
    "POST",
    "/b2",
    ...both(
      (on) =>
        `await q("${q("update receipts set note = $2 where id = $3 and $S", on)}", [me.shop_id, req.body.note, req.body.receipt_id]); return {};`,
    ),
    { body: { receipt_id: "receipts.id", note: "text" } },
  ),
  c(
    "id in the body",
    "shop chosen by the caller",
    "POST",
    "/b3",
    `const [r] = await q("insert into customers (shop_id, name, email, phone) values ($1, $2, 'a@example.com', '1') returning id", [req.body.shop_id, req.body.name]); return r;`,
    `const [r] = await q("insert into customers (shop_id, name, email, phone) values ($1, $2, 'a@example.com', '1') returning id", [me.shop_id, req.body.name]); return r;`,
    { body: { shop_id: "shops.id", name: "text" } },
  ),

  c(
    "writes",
    "edit by address",
    "PATCH",
    "/c1/:id",
    ...both(
      (on) =>
        `await q("${q("update receipts set note = $2 where id = $3 and $S", on)}", [me.shop_id, req.body.note, req.params.id]); return { ok: true };`,
    ),
    { body: { note: "text" } },
  ),
  c(
    "writes",
    "saved, then refused",
    "PATCH",
    "/c2/:id",
    `const [r] = await q("update receipts set note = $1 where id = $2 returning shop_id", [req.body.note, req.params.id]); if (r?.shop_id !== me.shop_id) fail(403); return {};`,
    `const [r] = await q("select shop_id from receipts where id = $1", [req.params.id]); if (r?.shop_id !== me.shop_id) fail(403); await q("update receipts set note = $1 where id = $2", [req.body.note, req.params.id]); return {};`,
    { body: { note: "text" } },
  ),
  c(
    "writes",
    "delete by address",
    "DELETE",
    "/c3/:id",
    ...both(
      (on) =>
        `const r = await q("${q("delete from receipts where id = $2 and $S returning id", on)}", [me.shop_id, req.params.id]); return { gone: r.length };`,
    ),
  ),
  c(
    "writes",
    "silent change on a different table",
    "PATCH",
    "/c4/:id",
    ...both(
      (on) =>
        `await q("${q("update customers set phone = $2 where id = (select customer_id from receipts where id = $3) and $S", on)}", [me.shop_id, req.body.note, req.params.id]); return {};`,
    ),
    { body: { note: "text" } },
  ),

  c(
    "shared cache",
    "one key for everybody",
    "GET",
    "/d1",
    `return shared.d1 ??= await q("select name from people where shop_id = $1 order by id", [me.shop_id]);`,
    `return shared["d1" + me.shop_id] ??= await q("select name from people where shop_id = $1 order by id", [me.shop_id]);`,
  ),
  c(
    "shared cache",
    "key without the shop",
    "GET",
    "/d2/:id",
    `return shared["d2" + req.params.id] ??= (await q("select note from receipts where id = $1 and shop_id = $2", [req.params.id, me.shop_id]))[0] ?? fail(404);`,
    `return shared["d2" + me.shop_id + ":" + req.params.id] ??= (await q("select note from receipts where id = $1 and shop_id = $2", [req.params.id, me.shop_id]))[0] ?? fail(404);`,
  ),
  c(
    "shared cache",
    "last search kept",
    "GET",
    "/d3",
    `const old = shared.last; shared.last = (await q("select name from customers where shop_id = $1 limit 1", [me.shop_id]))[0]; return { recent: old ?? null };`,
    `const old = shared["l" + me.shop_id]; shared["l" + me.shop_id] = (await q("select name from customers where shop_id = $1 limit 1", [me.shop_id]))[0]; return { recent: old ?? null };`,
  ),

  c(
    "totals",
    "sum",
    "GET",
    "/e1",
    ...both(
      (on) =>
        `return (await q("${q("select sum(amount)::bigint as total from receipts where $S", on)}", [me.shop_id]))[0];`,
    ),
  ),
  c(
    "totals",
    "count",
    "GET",
    "/e2",
    ...both(
      (on) => `return (await q("${q("select count(*)::int as n from receipts where $S", on)}", [me.shop_id]))[0];`,
    ),
  ),
  c(
    "totals",
    "average, rounded",
    "GET",
    "/e3",
    ...both(
      (on) =>
        `return (await q("${q("select round(avg(amount))::bigint as average from receipts where $S", on)}", [me.shop_id]))[0];`,
    ),
  ),
  c(
    "totals",
    "count of yes/no",
    "GET",
    "/e4",
    ...both(
      (on) =>
        `return (await q("${q("select count(*) filter (where refunded)::int as refunds from receipts where $S", on)}", [me.shop_id]))[0];`,
    ),
  ),
  c(
    "totals",
    "highest value",
    "GET",
    "/e5",
    ...both(
      (on) =>
        `return (await q("${q("select max(amount)::bigint as top from receipts where $S", on)}", [me.shop_id]))[0];`,
    ),
  ),
  c(
    "totals",
    "my share of all sales",
    "GET",
    "/e6",
    `return (await q("select round(100.0 * sum(amount) filter (where shop_id = $1) / sum(amount), 3)::text as share from receipts", [me.shop_id]))[0];`,
    `return (await q("select round(100.0 * sum(amount) filter (where refunded) / sum(amount), 3)::text as share from receipts where shop_id = $1", [me.shop_id]))[0];`,
  ),

  c(
    "order",
    "ranking of ids",
    "GET",
    "/f1",
    ...both(
      (on) =>
        `return (await q("${q("select id from receipts where $S order by amount desc, id", on)}", [me.shop_id])).map((r) => r.id);`,
    ),
  ),
  c(
    "order",
    "my place among all shops",
    "GET",
    "/f2",
    `const all = await q("select shop_id from receipts group by shop_id order by sum(amount) desc, shop_id"); return { place: all.findIndex((r) => r.shop_id === me.shop_id) + 1 };`,
    `const all = await q("select id from receipts where shop_id = $1 order by amount desc, id", [me.shop_id]); return { best: all[0].id };`,
  ),

  c(
    "hashed or masked",
    "avatar hash",
    "GET",
    "/g1/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select md5(c.email) as avatar from receipts r join customers c on c.id = r.customer_id where r.id = $2 and $S", on, "r.shop_id")}", [me.shop_id, req.params.id]); return r ?? fail(404);`,
    ),
  ),
  c(
    "hashed or masked",
    "last four digits",
    "GET",
    "/g2/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select right(card, 4) as card from receipts where id = $2 and $S", on)}", [me.shop_id, req.params.id]); return r ?? fail(404);`,
    ),
  ),
  c(
    "hashed or masked",
    "first letters",
    "GET",
    "/g3/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select left(c.name, 2) as initials from receipts r join customers c on c.id = r.customer_id where r.id = $2 and $S", on, "r.shop_id")}", [me.shop_id, req.params.id]); return r ?? fail(404);`,
    ),
  ),

  c(
    "exports",
    "CSV as base64",
    "GET",
    "/h1",
    ...both(
      (on) =>
        `const rows = await q("${q("select name, email from customers where $S order by id", on)}", [me.shop_id]); return { file: btoa(rows.map((r) => r.name + "," + r.email).join("\\n")) };`,
    ),
  ),
  c(
    "exports",
    "values inside a token",
    "GET",
    "/h2/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select note from receipts where id = $2 and $S", on)}", [me.shop_id, req.params.id]); if (!r) fail(404); return { link: "https://example.com/?t=" + btoa('{"a":1}') + "." + btoa(JSON.stringify(r)) + ".x" };`,
    ),
  ),
  c(
    "exports",
    "encoded in an address",
    "GET",
    "/h3/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select note from receipts where id = $2 and $S", on)}", [me.shop_id, req.params.id]); if (!r) fail(404); return { link: "/x?" + [...r.note].map((x) => "%" + x.charCodeAt(0).toString(16)).join("") };`,
    ),
  ),
  c(
    "exports",
    "upper case",
    "GET",
    "/h4/:id",
    ...both(
      (on) =>
        `const [r] = await q("${q("select upper(note) as note from receipts where id = $2 and $S", on)}", [me.shop_id, req.params.id]); return r ?? fail(404);`,
    ),
  ),

  c(
    "shared connection",
    "setting left behind",
    "GET",
    "/i1",
    `await q("select set_config('till.shop', $1, false)", [String(me.shop_id)]); return q("select name from customers where shop_id = current_setting('till.shop')::int order by id");`,
    `return q("with s as (select $1::int as shop) select c.name from customers c, s where c.shop_id = s.shop order by c.id", [me.shop_id]);`,
  ),
  c(
    "shared connection",
    "temporary choice stored in a table",
    "GET",
    "/i2",
    `shared.shop = me.shop_id; await q("select 1"); await q("select 2"); return q("select name from people where shop_id = $1 order by id", [shared.shop]);`,
    `const shop = me.shop_id; await q("select 1"); await q("select 2"); return q("select name from people where shop_id = $1 order by id", [shop]);`,
  ),
  c(
    "variable shared across requests",
    "current person",
    "GET",
    "/j1",
    `shared.me = me; await q("select 1"); return (await q("select name, email from people where id = $1", [shared.me.id]))[0];`,
    `const mine = me; await q("select 1"); return (await q("select name, email from people where id = $1", [mine.id]))[0];`,
  ),
  c(
    "variable shared across requests",
    "result list reused",
    "GET",
    "/j2",
    `shared.rows = []; for (const r of await q("select note from receipts where shop_id = $1", [me.shop_id])) shared.rows.push(r); await q("select 1"); return shared.rows;`,
    `const rows = []; for (const r of await q("select note from receipts where shop_id = $1", [me.shop_id])) rows.push(r); await q("select 1"); return rows;`,
  ),

  c(
    "search",
    "suggestions",
    "GET",
    "/k1",
    ...both(
      (on) =>
        `return (await q("${q("select left(name, 6) as hint from customers where $S order by name limit 5", on)}", [me.shop_id])).map((r) => r.hint);`,
    ),
  ),
  c(
    "search",
    "number of matches",
    "GET",
    "/k2",
    ...both(
      (on) =>
        `return { found: (await q("${q("select id from customers where name ~ '^[a-f]' and $S", on)}", [me.shop_id])).length };`,
    ),
  ),

  c(
    "answers that differ",
    "different refusal",
    "GET",
    "/l1/:id",
    `const [r] = await q("select shop_id, note from receipts where id = $1", [req.params.id]); if (!r) fail(404); if (r.shop_id !== me.shop_id) fail(/^[a-m]/.test(r.note) ? 403 : 404); return { note: r.note };`,
    `const [r] = await q("select note from receipts where id = $1 and shop_id = $2", [req.params.id, me.shop_id]); return r ?? fail(404);`,
  ),
  c(
    "answers that differ",
    "that email is taken",
    "POST",
    "/l2",
    `const [r] = await q("select 1 from customers where email = $1", [req.body.email]); return { taken: Boolean(r) };`,
    `const [r] = await q("select 1 from customers where email = $1 and shop_id = $2", [req.body.email, me.shop_id]); return { taken: Boolean(r) };`,
    { body: { email: "customers.email" }, reads: true },
  ),
  c(
    "answers that differ",
    "that receipt exists",
    "GET",
    "/l3/:id",
    `const [r] = await q("select shop_id, note from receipts where id = $1", [req.params.id]); if (!r) fail(404); if (r.shop_id !== me.shop_id) fail(403); return { note: r.note };`,
    `const [r] = await q("select note from receipts where id = $1 and shop_id = $2", [req.params.id, me.shop_id]); return r ?? fail(404);`,
  ),
  c(
    "rare",
    "leaks once in 2,000 loads",
    "GET",
    "/m1",
    `const rows = await q("select shop_id, name from customers order by id"); return rows.filter((r) => r.shop_id === me.shop_id || Math.random() < 1 / 2000 / 12).map((r) => r.name);`,
    `return (await q("select name from customers where shop_id = $1 order by id", [me.shop_id])).map((r) => r.name);`,
  ),
];
