"""Throwaway: a test for noisy pages that may stop at any time without raising its false-alarm rate.

Each round we flip a fair coin and show the page one of two worlds: victim data as is, or victim data re-drawn.
A guesser that has only seen earlier rounds tries to name the coin from the page. If the page does not depend on the
victim, no guesser can beat 1/2, whatever the noise looks like. We bet on its guesses; money can only grow if it leaks.
"""
import hashlib, math, random
from collections import Counter, defaultdict

def money(page, rng, rounds, stop):
    seen = {0: Counter(), 1: Counter()}; wealth = 1.0; right = wrong = 0
    for t in range(1, rounds + 1):
        b = rng.randrange(2); x = page(b, rng)
        s0, s1 = [(seen[k][x] + .5) / (sum(seen[k].values()) + 1) for k in (0, 1)]
        if s0 != s1:
            g = 0 if s0 > s1 else 1
            edge = max(0.0, (right - wrong) / (right + wrong + 2))          # bet small until the guesser has earned trust
            lam = min(.9, max(.25, edge))
            wealth *= 1 + lam * (1 if g == b else -1); right += g == b; wrong += g != b
        seen[b][x] += 1
        if wealth >= stop: return t, wealth
    return None, wealth

rng = random.Random(3)
SAFE = {
    "random greeting": lambda b, r: r.choice(["hi", "hello", "hey", "welcome"]),
    "90% cached, 10% refreshed": lambda b, r: "old" if r.random() < .9 else "new",
    "order shuffles between 3 layouts": lambda b, r: r.choice("ABC"),
}
LEAKY = {
    "total shown exactly": lambda b, r: b,
    "leak on 1 page view in 2, else noise": lambda b, r: (b if r.random() < .5 else r.choice("xyz")),
    "AI answer: 35% mention, 12 phrasings": lambda b, r: (f"leak{b}-{r.randrange(2)}" if r.random() < .35 else f"p{r.randrange(12)}"),
    "AI answer: 15% mention, 12 phrasings": lambda b, r: (f"leak{b}-{r.randrange(2)}" if r.random() < .15 else f"p{r.randrange(12)}"),
}
STOP = 1000  # false-alarm chance for a single check stays at or below 1 in 1,000, at every stopping time
print(f"alarm when the bet has grown {STOP}x (promised false-alarm rate <= {1/STOP:.1%})\n")
for n, p in SAFE.items():
    N = 20000; bad = sum(money(p, rng, 200, STOP)[0] is not None for _ in range(N)); print(f"safe   {n:38s} false alarms {bad}/{N} = {bad/N:.3%}")
for n, p in LEAKY.items():
    N = 1000; ts = sorted(t for t, _ in (money(p, rng, 2000, STOP) for _ in range(N)) if t); print(f"leaky  {n:38s} caught {len(ts)/N:.0%} within 2000 rounds, median {ts[len(ts)//2] if ts else '-'} rounds, 90% by {ts[int(.9*len(ts))] if ts else '-'}")
