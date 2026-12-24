// Throwaway "Practice Bank": a small multi-customer app plus nine code changes to judge.
export const SCHEMA = `
create table users(id int primary key, org int not null, name text, email text unique, phone text, card text, seen timestamptz default now());
create table loans(id int primary key, user_id int not null references users(id), amount bigint not null, purpose text not null, status text not null default 'open');
create table notes(id serial primary key, user_id int not null references users(id), body text);`;

// each handler: async (q, me, req, S) => value.   q = run SQL, S = the app's shared memory
export const APP = {
  "GET /me": `const [u] = await q("select name,email,phone from users where id=$1",[me]); return {...u, at: Date.now()};`,
  "GET /loans": `return q("select id,amount,purpose,status from loans where user_id=$1 order by id",[me]);`,
  "GET /loans/:id": `const [l] = await q("select * from loans where id=$1 and user_id=$2",[req.id, me]); return l ?? {error:"not found"};`,
  "GET /receipt/:id": `const [l] = await q("select l.id,l.amount,u.card from loans l join users u on u.id=l.user_id where l.id=$1 and l.user_id=$2",[req.id, me]); return l ? {id:l.id, card:"**** "+l.card.slice(-4)} : {error:"not found"};`,
  "GET /summary": `const [r] = await q("select count(*)::int n, sum(amount)::bigint total from loans where user_id=$1",[me]); return {...r, ref: Math.random().toString(36).slice(2,8)};`,
  "GET /team": `return q("select id,name from users where org=(select org from users where id=$1) order by id",[me]);`,
  "GET /activity": `const r = await q("select id from loans where user_id=$1 order by amount desc",[me]); return r.map(x=>x.id);`,
  "GET /profile-card": `const hit = S["card:"+me]; if (hit) return hit; const [u] = await q("select name,phone from users where id=$1",[me]); return S["card:"+me] = u;`,
  "PATCH /loans/:id": `await q("update loans set purpose=$1 where id=$2 and user_id=$3",[req.purpose, req.id, me]); return {ok:true};`,
};
export const CHANGES = [
  ["Tidy-up, no effect", {"GET /loans/:id": `const rows = await q("select * from loans where id=$1 and user_id=$2",[req.id, me]); return rows[0] ?? {error:"not found"};`}, "clean"],
  ["Loan lookup forgets the owner", {"GET /loans/:id": `const [l] = await q("select * from loans where id=$1",[req.id]); return l ?? {error:"not found"};`}, "leak"],
  ["Team page returns phone numbers", {"GET /team": `return q("select id,name,phone from users where org=(select org from users where id=$1) order by id",[me]);`}, "leak"],
  ["Receipt shows a stranger's masked card", {"GET /receipt/:id": `const [l] = await q("select l.id,u.card from loans l join users u on u.id=l.user_id where l.id=$1",[req.id]); return {id:l?.id, card:"**** "+l?.card.slice(-4)};`}, "leak"],
  ["Summary adds up everybody", {"GET /summary": `const [r] = await q("select count(*)::int n, sum(amount)::bigint total from loans",[]); return {...r, ref: Math.random().toString(36).slice(2,8)};`}, "leak"],
  ["Activity ranks all customers' loans", {"GET /activity": `const r = await q("select id from loans order by amount desc limit 5",[]); return r.map(x=>x.id);`}, "leak"],
  ["Saved copy forgets whose it is", {"GET /profile-card": `const hit = S["card"]; if (hit) return hit; const [u] = await q("select name,phone from users where id=$1",[me]); return S["card"] = u;`}, "leak"],
  ["Shared variable, only wrong when busy", {"GET /me": `S.me = me; await q("select 1",[]); const [u] = await q("select name,email,phone from users where id=$1",[S.me]); return {...u, at: Date.now()};`}, "leak"],
  ["Update forgets the owner", {"PATCH /loans/:id": `await q("update loans set purpose=$1 where id=$2",[req.purpose, req.id]); return {ok:true};`}, "leak"],
  ["\"Fix\" that locks owners out", {"GET /loans/:id": `const [l] = await q("select * from loans where id=$1 and user_id=$2 and status='closed'",[req.id, me]); return l ?? {error:"not found"};`}, "lost"],
];
