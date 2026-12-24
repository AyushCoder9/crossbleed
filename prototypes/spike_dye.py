"""Throwaway feasibility test for "data that names its owner".

Every value we seed is a normal-looking string that secretly carries (owner, kind, check).
We then read an app we did not write (VAmPI, a deliberately vulnerable training API) as one
ordinary user and as nobody, decode every response, and list whose data turned up.
No endpoint is described to the tool: paths come from the app's own API description.

We do it twice: vulnerable=0 ("before the change") and vulnerable=1 ("after the change").
"""
import base64, hashlib, hmac, json, random, re, subprocess, sys, time, urllib.error, urllib.request

KEY = b"spike-key"
ALPHA = "abcdefghijklmnopqrstuvwxyz234567"
KINDS = ["username", "email", "book_title", "book_secret", "password"]
OWNER_BITS, KIND_BITS, TAG_BITS = 16, 4, 30          # 50 bits = 10 characters
N = OWNER_BITS + KIND_BITS + TAG_BITS


def prf(x, r, n):
    return int.from_bytes(hmac.new(KEY, f"{r}:{x}".encode(), hashlib.sha256).digest()[:8], "big") & ((1 << n) - 1)


def scramble(v, inv=False):                          # small keyed Feistel so values look random
    h = N // 2; L, R = v >> h, v & ((1 << h) - 1)
    for r in (range(6) if not inv else reversed(range(6))):
        if not inv: L, R = R, L ^ prf(R, r, h)
        else: L, R = R ^ prf(L, r, h), L
    return (L << h) | R


def encode(owner, kind):
    p = (owner << KIND_BITS) | KINDS.index(kind)
    v = scramble((p << TAG_BITS) | prf(p, "tag", TAG_BITS))
    return "".join(ALPHA[(v >> (5 * i)) & 31] for i in reversed(range(10)))


def decode(s):
    v = 0
    for c in s: v = (v << 5) | ALPHA.index(c)
    v = scramble(v, True); p = v >> TAG_BITS
    if v & ((1 << TAG_BITS) - 1) != prf(p, "tag", TAG_BITS): return None
    k = p & ((1 << KIND_BITS) - 1)
    return (p >> KIND_BITS, KINDS[k]) if k < len(KINDS) else None


def scan(text):
    low = text.lower(); found = set()
    for m in re.finditer(r"[a-z2-7]{10,}", low):
        run = m.group()
        for i in range(len(run) - 9):
            d = decode(run[i:i + 10])
            if d: found.add(d)
    return found


def call(base, method, path, body=None, token=None):
    h = {"Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    r = urllib.request.Request(base + path, method=method, headers=h, data=json.dumps(body).encode() if body else None)
    try:
        with urllib.request.urlopen(r, timeout=10) as x: return x.status, x.read().decode("utf8", "replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode("utf8", "replace")
    except Exception as e: return 0, str(e)


def run(vuln, port, owners=12):
    name = f"spike-vampi-{vuln}"
    subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    subprocess.run(["docker", "run", "-d", "--name", name, "-e", f"vulnerable={vuln}", "-e", "tokentimetolive=3600",
                    "-p", f"127.0.0.1:{port}:5000", "erev0s/vampi:latest"], check=True, capture_output=True)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(60):
            if call(base, "GET", "/createdb")[0] == 200: break
            time.sleep(0.5)
        toks = {}
        for o in range(owners):
            u, pw = encode(o, "username"), encode(o, "password")
            s1, b1 = call(base, "POST", "/users/v1/register", {"username": u, "password": pw, "email": encode(o, "email") + "@example.com"})
            s2, b2 = call(base, "POST", "/users/v1/login", {"username": u, "password": pw})
            toks[o] = json.loads(b2).get("auth_token")
            s3, b3 = call(base, "POST", "/books/v1", {"book_title": encode(o, "book_title"), "secret": encode(o, "book_secret")}, toks[o])
            if o == 0: print(f"  seed check: register {s1}, login {s2}, add book {s3}")
        spec = json.loads(call(base, "GET", "/openapi.json")[1])
        paths = [p for p, ops in spec["paths"].items() if "get" in ops and p not in ("/createdb",)]
        seen, exposures, calls = set(), {}, 0
        for who, tok in (("signed-in stranger", toks[0]), ("nobody (no login)", None)):
            values = set()
            for rnd in range(2):                      # second round reuses values learned in the first
                for p in paths:
                    names = re.findall(r"{(\w+)}", p)
                    urls = [p] if not names else [re.sub(r"{\w+}", v, p) for v in sorted(values)]
                    for u in urls:
                        if (who, u) in seen: continue
                        seen.add((who, u)); calls += 1
                        st, body = call(base, "GET", u, token=tok)
                        for own, kind in scan(body):
                            values.add(encode(own, kind))
                            if own != 0 and encode(own, kind) not in u:   # ignore values we put in the request ourselves
                                exposures.setdefault((who, p, kind), set()).add(own)
        return exposures, calls, paths
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


def false_positive_check():
    words = open("/usr/share/dict/words", errors="ignore").read()
    rnd = random.Random(7)
    noise = "".join(rnd.choice(ALPHA) for _ in range(3_000_000))
    windows = sum(max(0, len(r) - 9) for r in re.findall(r"[a-z2-7]{10,}", words.lower())) + len(noise) - 9
    return windows, len(scan(words)) + len(scan(noise))


def transforms():
    v = encode(777, "email"); want = (777, "email")
    t = {"as is": v, "upper case": v.upper(), "inside a sentence": f"Dear {v}, your order", "inside a URL": f"/x?u={v}&y=1",
         "base64 (decoded first)": base64.b64encode(v.encode()).decode(), "cut to first 6": v[:6], "masked": "******" + v[-4:],
         "hashed": hashlib.sha256(v.encode()).hexdigest()}
    out = {}
    for k, s in t.items():
        hit = want in scan(s)
        if not hit:
            for m in re.findall(r"[A-Za-z0-9+/]{12,}={0,2}", s):
                try: hit = hit or want in scan(base64.b64decode(m + "=" * (-len(m) % 4)).decode("latin1"))
                except Exception: pass
        out[k] = hit
    return out


assert decode(encode(123, "email")) == (123, "email")
print("before the change (vulnerable=0)"); before, c0, paths = run(0, 5101)
print("after the change (vulnerable=1)"); after, c1, _ = run(1, 5102)
print(f"\nGET paths taken from the app's own API description: {paths}\nrequests sent: {c0} + {c1}")
print("\nwhose data turned up (other people's values), before -> after")
for k in sorted(set(before) | set(after)):
    b, a = len(before.get(k, ())), len(after.get(k, ()))
    print(f"  {'NEW ' if a and not b else 'gone' if b and not a else 'same'} {k[0]:20s} {k[1]:22s} {k[2]:12s} {b:2d} -> {a:2d} of 11 people")
w, f = false_positive_check(); print(f"\nfalse alarms on unmarked text: {f} in {w:,} positions checked")
print("survives:", transforms())
