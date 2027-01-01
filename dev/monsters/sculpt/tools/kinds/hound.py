"""Spineback Hound: Cinderborn."""
from styles import cinderborn as S

STYLE = 'cinderborn'
BUDGET = 'small'
FIT = 1.0  # authored size -> model units, so the body fills the unchanged hitbox
META = S.META['hound']


def build(h): return S.hound(h)
