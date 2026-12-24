"""Throwaway: from a real app's schema alone, how many tables can be traced to the customer that owns them?"""
import re, sys, collections
def prisma(t):
    E, tables = collections.defaultdict(list), []
    for m in re.finditer(r"^model (\w+) \{(.*?)^\}", t, re.S | re.M):
        n, body = m.groups(); tables.append(n)
        cols = dict(re.findall(r"^\s+(\w+)\s+([\w\[\]?]+)", body, re.M))
        for l in body.splitlines():
            r = re.match(r"\s+\w+\s+(\w+)\??\s.*@relation\((.*)\)", l)
            f = r and re.search(r"fields:\s*\[([^\]]+)\]", r[2])
            if f: E[n].append((r[1], any(cols.get(c.strip(), "").endswith("?") for c in f[1].split(","))))
    return tables, E
def rails(t):
    E, cols = collections.defaultdict(list), {}
    for m in re.finditer(r'create_table "(\w+)"(.*?)^  end', t, re.S | re.M): cols[m[1]] = re.findall(r't\.(?:bigint|integer) "(\w+)_id"(.*)', m[2])
    fk = re.findall(r'add_foreign_key "(\w+)", "(\w+)"', t); n_fk = len(fk)
    for a, b in fk: E[a].append((b, False))
    for n, cs in cols.items():                                    # no real foreign key: fall back to the column's name
        for c, rest in cs:
            for p in (c + "s", c + "es", c[:-1] + "ies"):
                if p in cols: E[n].append((p, "null: false" not in rest)); break
    return list(cols), E, n_fk
def reach(tables, E, roots, required):
    ok, grew = set(roots), True
    while grew:
        grew = False
        for t in tables:
            if t not in ok and any(p in ok and not (required and opt) for p, opt in E[t]): ok.add(t); grew = True
    return ok
APPS = {"calcom.prisma": (["Team"], ["User"]), "documenso.prisma": (["Organisation"], ["User"]), "formbricks.prisma": (["Organization"], ["User"]), "langfuse.prisma": (["Organization"], ["User"]), "trigger.prisma": (["Organization"], ["User"]), "chatwoot.rb": (["accounts"], ["users"])}
print(f"{'app':12s} tables  to company (required link)  to company (any link)  to company or person  left over"); tot = [0] * 4
for f, (org, person) in APPS.items():
    try: src = open("data/" + f).read()
    except OSError: continue
    r = rails(src) if f.endswith(".rb") else prisma(src); T, E = r[0], r[1]
    if not T or any(x not in T for x in org + person): print(f, "skipped: roots not found in", len(T), "tables"); continue
    a, b, c = reach(T, E, org, True), reach(T, E, org, False), reach(T, E, org + person, False)
    left = sorted(set(T) - c); tot = [x + y for x, y in zip(tot, (len(T), len(a), len(b), len(c)))]
    p = lambda s: f"{len(s):4d} ({len(s) / len(T):4.0%})"
    print(f"{f.split('.')[0]:12s} {len(T):5d}   {p(a):>24s}  {p(b):>21s}  {p(c):>20s}  {len(left)}: {', '.join(left[:7])}{' ...' if len(left) > 7 else ''}" + (f"  [{r[2]} real foreign keys]" if len(r) > 2 else ""))
print(f"{'total':12s} {tot[0]:5d}   {tot[1] / tot[0]:24.0%}  {tot[2] / tot[0]:21.0%}  {tot[3] / tot[0]:20.0%}")
