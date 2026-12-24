"""Throwaway test on a real open-source app: Memos 0.8.3 (vulnerable), 0.9.0 and 0.9.1 (fixed).

Seed three ordinary people with self-naming data, act as one of them, then ask two questions:
  READ   did anybody else's value reach me?            (decode every response)
  WRITE  did a row belonging to somebody else change?  (compare the database before and after)
Routes come from the app's source. Field names for writes were given to the script by hand.
"""
import json, os, re, shutil, sqlite3, subprocess, sys, tempfile, time, urllib.error, urllib.request, uuid
import importlib.util
src = open("/tmp/spike-dye/spike_dye.py").read().split("def call(")[0]
ns = {}; exec(src, ns)                                   # reuse the encoder/decoder only
ns["KINDS"][:] = ["username", "email", "nickname", "private memo", "public memo", "shortcut title", "shortcut filter", "file name", "file content"]
encode, scan = ns["encode"], ns["scan"]


class Session:
    def __init__(s, base): s.base, s.jar = base, {}
    def __call__(s, method, path, body=None, raw=None, ctype="application/json"):
        h = {"Content-Type": ctype}
        if s.jar: h["Cookie"] = "; ".join(f"{k}={v}" for k, v in s.jar.items())
        if "_csrf" in s.jar: h["X-CSRF-Token"] = s.jar["_csrf"]
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        r = urllib.request.Request(s.base + path, method=method, headers=h, data=data)
        try:
            with urllib.request.urlopen(r, timeout=10) as x:
                for c in x.headers.get_all("Set-Cookie") or []:
                    k, _, v = c.split(";")[0].partition("="); s.jar[k] = v
                return x.status, x.read().decode("utf8", "replace")
        except urllib.error.HTTPError as e: return e.code, e.read().decode("utf8", "replace")
        except Exception as e: return 0, str(e)


def data(res):
    try: return json.loads(res[1])["data"]
    except Exception: return None


def upload(s, name, content):
    b = uuid.uuid4().hex
    raw = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}.txt"\r\nContent-Type: text/plain\r\n\r\n{content}\r\n--{b}--\r\n').encode()
    return data(s("POST", "/api/resource", raw=raw, ctype=f"multipart/form-data; boundary={b}"))


def rows(name):
    """Every row in the app's database, keyed by table and id, with who it belongs to."""
    d = tempfile.mkdtemp(); out = {}
    for f in ("memos_prod.db", "memos_prod.db-wal", "memos_prod.db-shm"):
        subprocess.run(["docker", "cp", f"{name}:/var/opt/memos/{f}", d], capture_output=True)
    db = sqlite3.connect(f"{d}/memos_prod.db"); db.row_factory = sqlite3.Row
    for t, own in (("user", "id"), ("memo", "creator_id"), ("shortcut", "creator_id"), ("resource", "creator_id")):
        for r in db.execute(f"select * from {t}"): out[(t, r["id"])] = (r[own], {k: r[k] for k in r.keys() if k != "updated_ts"})
    db.close(); shutil.rmtree(d); return out


def run(ver, port):
    name = "spike-memos"; subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    subprocess.run(["docker", "run", "-d", "--name", name, "-p", f"127.0.0.1:{port}:5230", f"neosmemo/memos:{ver}"], check=True, capture_output=True)
    base = f"http://127.0.0.1:{port}"; found = set()
    try:
        host = Session(base)
        def new():                                       # a visitor who has opened the site once
            x = Session(base); x("GET", "/api/ping"); return x
        for _ in range(60):
            if host("GET", "/api/ping")[0] == 200: break
            time.sleep(.5)
        assert host("POST", "/api/auth/signup", {"username": "hostuser", "password": "hostpass1", "role": "HOST"})[0] == 200
        P = {}
        for o in (1, 2, 3):
            u = data(host("POST", "/api/user", {"username": encode(o, "username"), "email": encode(o, "email") + "@example.com", "nickname": encode(o, "nickname"), "password": "userpass1", "role": "USER"}))
            assert u, "could not create test user"
            s = new(); r = s("POST", "/api/auth/signin", {"username": encode(o, "username"), "password": "userpass1"}); assert r[0] == 200, r
            P[o] = dict(s=s, id=u["id"])
        def seed(o):
            s = P[o]["s"]
            flt = json.dumps([{"type": "TEXT", "value": {"operator": "CONTAIN", "value": encode(o, "shortcut filter")}, "relation": "AND"}])
            return dict(memo=data(s("POST", "/api/memo", {"content": encode(o, "private memo"), "visibility": "PRIVATE"}))["id"],
                        pub=data(s("POST", "/api/memo", {"content": encode(o, "public memo"), "visibility": "PUBLIC"}))["id"],
                        shortcut=data(s("POST", "/api/shortcut", {"title": encode(o, "shortcut title"), "payload": flt}))["id"],
                        resource=upload(s, encode(o, "file name"), encode(o, "file content"))["id"])
        for o in P: P[o].update(seed(o))
        me = P[1]; ids = range(1, 14); uids = [P[o]["id"] for o in P]

        # ---- READ
        gets = {"/api/memo": [""] + [f"?creatorId={u}" for u in uids] + [f"?creatorId={u}&visibility=PRIVATE" for u in uids], "/api/memo/all": [""], "/api/memo/:id": ids,
                "/api/memo/:id/resource": ids, "/api/memo/stats": [f"?creatorId={u}" for u in uids], "/api/shortcut": [""] + [f"?creatorId={u}" for u in uids], "/api/shortcut/:id": ids,
                "/api/resource": [""], "/api/resource/:id": ids, "/api/resource/:id/blob": ids, "/api/user": [""], "/api/user/:id": uids, "/api/tag": [f"?creatorId={u}" for u in uids], "/u/:id/rss.xml": uids}
        n = 0
        for who, s in (("signed-in stranger", me["s"]), ("nobody", new())):
            for route, vals in gets.items():
                for v in vals:
                    path = route.replace(":id", str(v)) if ":id" in route else route + str(v)
                    st, body = s("GET", path); n += 1
                    for own, kind in scan(body):
                        if own != 1 or who == "nobody": found.add(("READ", who, "GET " + route, kind))

        # ---- WRITE (a fresh victim object per attempt)
        def attempt(label, method, path, body):
            before = rows(name); st, _ = me["s"](method, path, body); after = rows(name)
            for k, (own, r) in before.items():
                if own == me["id"]: continue
                if k not in after: found.add(("WRITE", "signed-in stranger", label, f"{k[0]} deleted"))
                else:
                    for c in r:
                        if after[k][1][c] != r[c]: found.add(("WRITE", "signed-in stranger", label, f"{k[0]}.{c} changed"))
        fields = {"memo": [{"content": "changed"}, {"rowStatus": "ARCHIVED"}, {"visibility": "PUBLIC"}], "shortcut": [{"title": "changed"}, {"payload": "[]"}, {"rowStatus": "ARCHIVED"}], "resource": [{"filename": "changed"}]}
        for t, bodies in fields.items():
            for b in bodies:
                v = seed(2); attempt(f"PATCH /api/{t}/:id", "PATCH", f"/api/{t}/{v[t]}", b)
                v = seed(2); mine = seed(1); attempt(f"PATCH /api/{t}/:id (own id in URL, theirs in body)", "PATCH", f"/api/{t}/{mine[t]}", {**b, "id": v[t]})
            v = seed(2); attempt(f"DELETE /api/{t}/:id", "DELETE", f"/api/{t}/{v[t]}", None)
        for b in ({"nickname": "changed"}, {"email": "changed@example.com"}, {"username": "changedname"}, {"resetOpenId": True}, {"password": "changed12"}):
            attempt("PATCH /api/user/:id", "PATCH", f"/api/user/{P[3]['id']}", b)
            b2 = {k: (str(v) + "z" if isinstance(v, str) else v) for k, v in b.items()}
            attempt("PATCH /api/user/:id (own id in URL, theirs in body)", "PATCH", f"/api/user/{me['id']}", {**b2, "id": P[2]["id"]})
        return found, n
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


res = {}
for i, v in enumerate(("0.8.3", "0.9.0", "0.9.1")):
    res[v], n = run(v, 5240 + i); print(f"Memos {v}: {len(res[v])} cross-person effects seen ({n} read requests)")
print(f"\n{'what a stranger could do':92s} 0.8.3 0.9.0 0.9.1")
for k in sorted(set().union(*res.values())):
    print(f"{k[0]:5s} {k[1]:19s} {k[2]:58s} {k[3]:26s}"[:112].ljust(112), "  ".join(" X " if k in res[v] else " . " for v in res))
json.dump({v: sorted(map(list, r)) for v, r in res.items()}, open("/tmp/spike-dye/memos.json", "w"), indent=1)
