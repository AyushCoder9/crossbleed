"""Values that name their owner. A twin of the TypeScript module, checked against the same examples."""

from __future__ import annotations

import base64
import binascii
import gzip
import re
import zlib
from collections.abc import Iterator
from dataclasses import dataclass

__all__ = ["DEFAULT_KEY", "Mark", "encode_mark", "key_from", "scan_marks", "unwrap"]

_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567"
_VALUE = {c: i for i, c in enumerate(_ALPHABET)} | {c.upper(): i for i, c in enumerate(_ALPHABET)}
_M30 = 2**30 - 1
_M32 = 2**32 - 1
_RUN = re.compile(r"[A-Za-z2-7]{12,}")
_BASE64 = re.compile(rb"[A-Za-z0-9+/_-]{16,}")
_LIMIT = 20_000_000
LENGTH = 12

DEFAULT_KEY = (0x1F3A9C71, 0x7B24E6D5, 0x5C8D02AB, 0x39E1F467, 0x2B7E1516, 0x4CF5AD43)


def _round(x: int, k: int) -> int:
    x = ((x ^ k) * 0x9E3779B1) & _M32
    x ^= x >> 15
    x = (x * 0x85EBCA77) & _M32
    return (x ^ (x >> 13)) & _M30


def _checksum(left: int) -> int:
    x = ((left ^ 0x6A09E667) * 0xC2B2AE3D) & _M32
    x ^= x >> 16
    x = (x * 0x27D4EB2F) & _M32
    return (x ^ (x >> 15)) & _M30


def key_from(text: str) -> tuple[int, ...]:
    h = 0x811C9DC5
    units = text.encode("utf-16-le")
    for i in range(0, len(units), 2):
        h = ((h ^ int.from_bytes(units[i : i + 2], "little")) * 0x01000193) & _M32
    out = []
    for i in range(1, 7):
        h = ((h ^ i) * 0x01000193) & _M32
        x = ((h ^ (h >> 16)) * 0x45D9F3B) & _M32
        out.append(x ^ (x >> 16))
    return tuple(out)


@dataclass(frozen=True)
class Mark:
    person: int
    column: int
    at: int


def encode_mark(person: int, column: int, key: tuple[int, ...] = DEFAULT_KEY) -> str:
    if not 0 <= person < 2**14 or not 0 <= column < 2**16:
        raise ValueError("person must fit in 14 bits and column in 16")
    left = (person << 16) | column
    right = _checksum(left)
    for k in key:
        left, right = right, left ^ _round(right, k)
    return "".join(_ALPHABET[(half >> (5 * i)) & 31] for half in (left, right) for i in range(5, -1, -1))


def scan_marks(text: str | bytes, key: tuple[int, ...] = DEFAULT_KEY) -> Iterator[Mark]:
    if isinstance(text, bytes):
        text = text.decode("latin-1")
    for run in _RUN.finditer(text):
        s = run.group()
        value = 0
        for i, c in enumerate(s):
            value = ((value << 5) | _VALUE[c]) & (2**60 - 1)
            if i < LENGTH - 1:
                continue
            left, right = value >> 30, value & _M30
            for k in reversed(key):
                left, right = right ^ _round(left, k), left
            if right == _checksum(left):
                yield Mark(left >> 16, left & 0xFFFF, run.start() + i - LENGTH + 1)


def unwrap(body: bytes, depth: int = 3) -> Iterator[bytes]:
    """The body itself, then whatever is inside base64 or gzip, up to three layers and 20 MB."""
    yield body
    if depth == 0 or len(body) > _LIMIT:
        return
    if body[:2] == b"\x1f\x8b":
        try:
            yield from unwrap(zlib.decompressobj(31).decompress(body, _LIMIT), depth - 1)
        except (zlib.error, gzip.BadGzipFile):
            pass
        return
    for m in _BASE64.finditer(body):
        s = m.group().replace(b"-", b"+").replace(b"_", b"/")
        try:
            yield from unwrap(base64.b64decode(s + b"=" * (-len(s) % 4)), depth - 1)
        except (binascii.Error, ValueError):
            continue
