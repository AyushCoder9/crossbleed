from __future__ import annotations

from dataclasses import dataclass

import pytest

from . import encode_mark, key_from, scan_marks, unwrap


class Leak(AssertionError):
    pass


@dataclass(frozen=True)
class Company:
    name: str
    number: int
    book: Book

    def mark(self, column: str) -> str:
        """A 12-character value for this company, for example ``mark("customer.email")``."""
        return self.book._issue(self, column)


class Book:
    """Remembers every value it handed out, so a match is never a coincidence."""

    def __init__(self, project: str) -> None:
        self._key = key_from(project)
        self._companies: dict[str, Company] = {}
        self._columns: list[str] = []
        self._issued: dict[tuple[int, int], tuple[Company, str]] = {}

    def company(self, name: str) -> Company:
        return self._companies.setdefault(name, Company(name, len(self._companies) + 1, self))

    def _issue(self, company: Company, column: str) -> str:
        if column not in self._columns:
            self._columns.append(column)
        index = self._columns.index(column)
        self._issued[(company.number, index)] = (company, column)
        return encode_mark(company.number, index, self._key)

    def read(self, body: str | bytes) -> set[tuple[str, str]]:
        """(company, column) for every planted value inside the body."""
        raw = body.encode() if isinstance(body, str) else body
        return {
            (owner[0].name, owner[1])
            for layer in unwrap(raw)
            for m in scan_marks(layer, self._key)
            if (owner := self._issued.get((m.person, m.column)))
        }

    def check(self, body: str | bytes, viewer: Company | None) -> None:
        """Fails if the body holds a value of any company but the viewer's. ``viewer=None`` means signed out."""
        __tracebackhide__ = True
        strangers = sorted(x for x in self.read(body) if viewer is None or x[0] != viewer.name)
        if strangers:
            who = viewer.name if viewer else "somebody signed out"
            raise Leak(f"{who} was shown " + ", ".join(f"{column} of {owner}" for owner, column in strangers))


@pytest.fixture
def crossbleed(request: pytest.FixtureRequest) -> Book:
    return Book(request.node.nodeid)
