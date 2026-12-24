# crossbleed

Tests every code change for leaks between customers. It names whose data got out, which field, and where.

```bash
npx https://crossbleed.vercel.app/crossbleed.tgz init postgres://localhost/app_dev   # writes crossbleed.yml from your tables
npx https://crossbleed.vercel.app/crossbleed.tgz run                                 # exit code 1 if a new path is open
```

It fills a new, empty test database with made-up companies, signs in as each of them, and checks four things: whose values are on the page, whether your page moves when other companies' data changes, what the database really recorded, and what happens when everybody arrives at once.

It creates its own database and removes it afterwards. It never opens one that already exists, except `init`, which reads table definitions and no rows.

Docs: https://crossbleed.vercel.app/docs
