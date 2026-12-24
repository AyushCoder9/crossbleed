"""Throwaway: the twin run on an app I did not write (Memos), with no marks and no search for values.

Three copies of the same app. A and A2 hold the same data (their differences are noise). In B only PRIVATE things of
persons 2 and 3 differ: private memo text, shortcuts, file, email, and one extra private memo. Anything a stranger or
a visitor sees change in B can only come from private data. Containers remove themselves when stopped.
"""
import json, re, subprocess, time
src = open("/tmp/spike-dye/memos.py").read(); ns = {}; exec(src.split("def rows(name)")[0], ns)
Session, data, upload, encode, scan = (ns[k] for k in ("Session", "data", "upload", "encode", "scan"))
def world(ver, port, shift):
    name = f"spike-twin-{port}"
    subprocess.run(["docker", "run", "--rm", "-d", "--name", name, "-p", f"127.0.0.1:{port}:5230", f"neosmemo/memos:{ver}"], check=True, capture_output=True)
    base = f"http://127.0.0.1:{port}"; host = Session(base)
    def new():
        x = Session(base); x("GET", "/api/ping"); return x
    for _ in range(80):
        if host("GET", "/api/ping")[0] == 200: break
        time.sleep(.5)
    assert host("POST", "/api/auth/signup", {"username": "hostuser", "password": "hostpass1", "role": "HOST"})[0] == 200
    S = {}; ids = {}
    for o in (1, 2, 3):
        s_ = o + (shift if o != 1 else 0)                        # private values come from another draw in world B
        u = data(host("POST", "/api/user", {"username": encode(o, "username"), "email": encode(s_, "email") + "@example.com", "nickname": encode(o, "nickname"), "password": "userpass1", "role": "USER"})); assert u
        s = new(); assert s("POST", "/api/auth/signin", {"username": encode(o, "username"), "password": "userpass1"})[0] == 200
        S[o], ids[o] = s, u["id"]
        s("POST", "/api/memo", {"content": encode(s_, "private memo"), "visibility": "PRIVATE"}); s("POST", "/api/memo", {"content": encode(o, "public memo"), "visibility": "PUBLIC"})
        s("POST", "/api/shortcut", {"title": encode(s_, "shortcut title"), "payload": json.dumps([{"type": "TEXT", "value": {"operator": "CONTAIN", "value": encode(s_, "shortcut filter")}, "relation": "AND"}])})
        upload(s, encode(s_, "file name"), encode(s_, "file content"))
    if shift: S[2]("POST", "/api/memo", {"content": encode(2 + shift, "private memo"), "visibility": "PRIVATE"})
    return name, {"signed-in stranger": S[1], "nobody": new()}, list(ids.values())
def flat(v, p="", o=None):
    o = {} if o is None else o
    if isinstance(v, dict): o[p + "#"] = len(v); [flat(x, f"{p}/{k}", o) for k, x in v.items()]
    elif isinstance(v, list): o[p + "#"] = len(v); [flat(x, f"{p}/{i}", o) for i, x in enumerate(v)]
    else: o[p] = v
    return o
def view(s, path):
    st, body = s("GET", path)
    try: o = flat(json.loads(body))
    except Exception: o = {f"/line{i}": l for i, l in enumerate(re.split(r"(?<=>)", body))}
    o["status"] = st; return o, body
generic = lambda p: re.sub(r"/\d+", "/N", p)
for ver, port in (("0.8.3", 5260), ("0.9.0", 5270), ("0.9.1", 5280)):
    W = []
    for i, sh in enumerate((0, 0, 0, 100)): W.append(world(ver, port + i, sh)); time.sleep(2.3)
    try:
        uids = W[0][2]; ids = range(1, 14)
        gets = [("/api/memo", "/api/memo")] + [("/api/memo?creatorId=", f"/api/memo?creatorId={u}") for u in uids] + [("/api/memo/all", "/api/memo/all")] + [("/api/memo/:id", f"/api/memo/{i}") for i in ids] + [("/api/memo/:id/resource", f"/api/memo/{i}/resource") for i in ids] + \
               [("/api/memo/stats", f"/api/memo/stats?creatorId={u}") for u in uids] + [("/api/shortcut", "/api/shortcut")] + [("/api/shortcut?creatorId=", f"/api/shortcut?creatorId={u}") for u in uids] + [("/api/shortcut/:id", f"/api/shortcut/{i}") for i in ids] + [("/api/resource", "/api/resource")] + \
               [("/api/resource/:id", f"/api/resource/{i}") for i in ids] + [("/api/resource/:id/blob", f"/api/resource/{i}/blob") for i in ids] + [("/api/user", "/api/user")] + [("/api/user/:id", f"/api/user/{u}") for u in uids] + [("/api/tag", f"/api/tag?creatorId={u}") for u in uids] + [("/u/:id/rss.xml", f"/u/{u}/rss.xml") for u in uids]
        found, clean, noisy = {}, set(), set(); PRIVATE = {"email", "private memo", "shortcut title", "shortcut filter", "file name", "file content"}
        for who in ("signed-in stranger", "nobody"):
            for route, path in gets:
                (a, ta), (a2, _), (a3, _), (b, tb) = (view(w[1][who], path) for w in W)
                vol = {generic(k) for k in set(a) | set(a2) | set(a3) if not a.get(k) == a2.get(k) == a3.get(k)}      # differs although nothing changed: noise
                moved = {generic(k) for k in set(a) | set(b) if a.get(k) != b.get(k)} - vol
                if vol: noisy.add((who, route))
                if moved and not (scan(ta) | scan(tb)) and ver == "0.9.1": print("   example", who, path, "| before:", ta[:150].replace("\n", " "), "| after:", tb[:150].replace("\n", " "))
                if moved: found.setdefault((who, route), [set(), set()]); found[(who, route)][0] |= moved; found[(who, route)][1] |= {k for o, k in scan(ta) | scan(tb) if o % 100 != 1 and k in PRIVATE}
                else: clean.add((who, route))
        print(f"\nMemos {ver}: private data moves what others see on {len(found)} of {len({(w, r) for w in ('a', 'b') for r, _ in gets})} person/route pairs ({len(noisy)} pairs had noise that was cancelled)")
        for (who, r), (m, marks) in sorted(found.items()): print(f"  {who:19s} {r:26s} {'value visible: ' + ', '.join(sorted(marks)) if marks else 'NO private value visible, but it moved: ' + ', '.join(sorted(m)[:9])}")
    finally:
        for w in W: subprocess.run(["docker", "stop", "-t", "1", w[0]], capture_output=True)
