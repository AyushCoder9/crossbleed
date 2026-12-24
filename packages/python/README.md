# crossbleed for pytest

```bash
pip install crossbleed
```

Plants values that look random but name their owner, then fails the test if a response holds somebody else's.

```python
def test_receipts_stay_apart(crossbleed, client, db):
    ours, theirs = crossbleed.company("ours"), crossbleed.company("theirs")
    db.add(Receipt(shop=1, email=ours.mark("receipt.email") + "@example.com"))
    db.add(Receipt(shop=2, email=theirs.mark("receipt.email") + "@example.com"))

    reply = client.get("/receipts", headers=sign_in(shop=1))
    crossbleed.check(reply.content, viewer=ours)
```

The marks are the same as in the Crossbleed command-line tool, and both are tested against one shared list of examples.
This plugin covers copied values only. For totals, sort order, writes and load, use the [command-line tool](https://crossbleed.vercel.app/docs).
