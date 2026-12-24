"""Throwaway test of the "twin run" idea on a toy app (the app is ours, so this only checks the logic).

Marks are lost when a value is hashed, masked, counted or sorted. So instead of looking for
the value, change ONE person's data, keep everything else the same, and see whether anyone
else's screen changes. Repeat with fresh values so chance and noise are ruled out.
"""
import hashlib, itertools, random, string, time

R = random.Random(11)
word = lambda n=8: "".join(R.choice(string.ascii_lowercase) for _ in range(n))
person = lambda i: dict(id=i, tenant=i % 4, name=word(), email=word() + "@example.com", card="".join(R.choice("0123456789") for _ in range(16)),
                        balance=R.randrange(100, 999999), active=R.random() < .5, note=word(20))

ROUTES = {
    # leaks that a plain search for the value would miss
    "avatar (hashed email)":        (1, lambda db, me: [hashlib.md5(p["email"].encode()).hexdigest() for p in db]),
    "masked card in receipt":       (1, lambda db, me: ["****" + p["card"][-4:] for p in db]),
    "platform-wide total":          (1, lambda db, me: sum(p["balance"] for p in db)),
    "active user count":            (1, lambda db, me: sum(p["active"] for p in db)),
    "order sorted by balance":      (1, lambda db, me: [p["id"] for p in sorted(db, key=lambda p: p["balance"])]),
    "\"email already used\" hint":  (1, lambda db, me: any(p["email"][0] == "a" for p in db if p["tenant"] != me["tenant"])),
    # correct behaviour, some of it noisy
    "my profile":                   (0, lambda db, me: me["email"]),
    "my team":                      (0, lambda db, me: [p["name"] for p in db if p["tenant"] == me["tenant"]]),
    "page with clock and request id": (0, lambda db, me: (time.time_ns(), random.random(), me["name"])),
    "random greeting":              (0, lambda db, me: random.choice(["hi", "hello", "hey", "welcome"]) + me["name"]),
    "public price list":            (0, lambda db, me: [9, 19, 49]),
}


def follows(fn, db, me, victim, rounds):
    """True if the page tracks the victim's data: same data -> same page, new data -> new page."""
    changed = 0
    for _ in range(rounds):
        a1, a2 = fn(db, me), fn(db, me)              # same world twice: anything that differs is noise
        if a1 != a2: return None                     # too noisy to judge this way
        twin = [dict(person(p["id"])) if p["id"] == victim else p for p in db]
        changed += fn(twin, me) != a1
    return changed > 0


tp = fn_ = fp = tn = noisy = 0
print(f"{'route':34s} should leak   verdict")
for name, (leaky, fn) in ROUTES.items():
    db = [person(i) for i in range(12)]; me = db[0]
    v = [follows(fn, db, me, victim, 40) for victim in range(1, 12) if db[victim]["tenant"] != me["tenant"]]
    verdict = "too noisy" if None in v and True not in v else ("LEAK" if True in v else "clean")
    print(f"{name:34s} {'yes' if leaky else 'no':11s}   {verdict}")
    if verdict == "too noisy": noisy += 1
    elif leaky: tp += verdict == "LEAK"; fn_ += verdict != "LEAK"
    else: fp += verdict == "LEAK"; tn += verdict == "clean"
print(f"\nleaks caught {tp}, missed {fn_}; clean routes passed {tn}, wrongly flagged {fp}, needing noise removal {noisy}")

print("\nHow many fresh re-runs make a chance match negligible (12,000 owner/field pairs)?")
for label, space in (("9-digit ID", 10**9), ("date in 90 years", 32850), ("4 digits of a card", 10**4), ("yes/no", 2)):
    k = next(k for k in itertools.count(1) if 12000 * space ** -k < 1e-9)
    print(f"  {label:20s} one look: {min(1, 12000 / space):.2g}   needs {k} run(s) for under one in a billion")
