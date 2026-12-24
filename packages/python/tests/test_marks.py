import base64
import gzip
import json
import pathlib

import pytest

from crossbleed import DEFAULT_KEY, encode_mark, key_from, scan_marks
from crossbleed.plugin import Leak

VECTORS = json.loads((pathlib.Path(__file__).parents[2] / "core/test/vectors.json").read_text())


@pytest.mark.parametrize("v", VECTORS)
def test_same_marks_as_the_typescript_engine(v):
    key = key_from(v["key"]) if v["key"] else DEFAULT_KEY
    assert encode_mark(v["person"], v["column"], key) == v["mark"]
    assert [(m.person, m.column) for m in scan_marks(f"x-{v['mark'].upper()}!", key)] == [(v["person"], v["column"])]


def test_a_leak_is_named(crossbleed):
    ours, theirs = crossbleed.company("ours"), crossbleed.company("theirs")
    crossbleed.check(f"hello {ours.mark('user.email')}", viewer=ours)
    with pytest.raises(Leak, match=r"ours was shown user.email of theirs"):
        crossbleed.check(f"hello {theirs.mark('user.email')}", viewer=ours)


@pytest.mark.parametrize("wrap", [gzip.compress, base64.b64encode, lambda b: base64.urlsafe_b64encode(gzip.compress(b))])
def test_wrapped_values_are_read(crossbleed, wrap):
    m = crossbleed.company("theirs").mark("note").encode()
    with pytest.raises(Leak):
        crossbleed.check(wrap(b"text " + m), viewer=None)


def test_a_mark_nobody_issued_is_ignored(crossbleed):
    crossbleed.check(encode_mark(9, 9), viewer=None)
