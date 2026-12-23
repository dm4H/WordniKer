"""Fuzzy blacklist matching. One entry per line: "word", "two words", "porca *" (any word),
"bocchin*" (exact prefix), "entry | 0.8" (own tolerance), "#" starts a comment."""
import argparse
import csv
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path
import numpy as np
from rapidfuzz import fuzz, process
EPS = 1e-09

@dataclass
class Word:
    raw: str
    norm: str
    start: float
    end: float

@dataclass
class Entry:
    text: str
    tokens: list
    tolerance: float
    wildcard: bool

    @property
    def joined(self):
        return ' '.join(self.tokens)

    def window_sizes(self):
        n = len(self.tokens)
        if self.wildcard:
            return [n]
        sizes = [n, n + 1]
        if n >= 3:
            sizes.append(n - 1)
        return sizes

def norm_token(text):
    text = unicodedata.normalize('NFKD', text.lower())
    text = ''.join((c for c in text if not unicodedata.combining(c)))
    return re.sub('[^a-z0-9*]', '', text)

def make_words(items):
    words = []
    for raw, start, end in items:
        n = norm_token(raw)
        if n:
            words.append(Word(raw.strip(), n, float(start), float(end)))
    return words

def load_blacklist(path):
    entries = []
    for line in Path(path).read_text(encoding='utf-8-sig').splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        tol = None
        if '|' in line:
            line, t = line.rsplit('|', 1)
            tol = float(t.strip())
            line = line.strip()
        tokens = [norm_token(t) for t in line.split()]
        tokens = [t for t in tokens if t]
        if tokens:
            entries.append(Entry(line, tokens, tol, any(('*' in t for t in tokens))))
    return entries

def fuzzy_threshold(tol):
    tol = min(max(tol, 0.0), 1.0)
    return 0.95 - 0.25 * tol

def tok_score(t, w):
    if t.endswith('*'):
        return 1.0 if w.startswith(t[:-1]) else 0.0
    return fuzz.ratio(t, w) / 100

def find_matches(words, entries, tolerance, debug=False):
    window_cache = {}

    def windows(size):
        if size not in window_cache:
            window_cache[size] = [' '.join((w.norm for w in words[i:i + size])) for i in range(len(words) - size + 1)]
        return window_cache[size]
    candidates = []
    for entry in entries:
        tol = entry.tolerance if entry.tolerance is not None else tolerance
        thr = fuzzy_threshold(tol)
        best_debug = []
        for size in entry.window_sizes():
            texts = windows(size)
            if not texts:
                continue
            if entry.wildcard:
                fixed = [(j, t) for j, t in enumerate(entry.tokens) if t != '*']
                scores = np.array([min((tok_score(t, words[i + j].norm) for j, t in fixed)) for i in range(len(texts))])
            else:
                scores = process.cdist([entry.joined], texts, scorer=fuzz.ratio)[0] / 100
            for i in np.where(scores >= thr - EPS)[0]:
                candidates.append((float(scores[i]), int(i), size, entry))
            if debug:
                pass
        if debug:
            pass
    candidates.sort(key=lambda c: (-c[0], abs(c[2] - len(c[3].tokens))))
    used = set()
    chosen = []
    for score, i, size, entry in candidates:
        rng = set(range(i, i + size))
        if rng & used:
            continue
        used |= rng
        chosen.append((i, size, entry, score))
    chosen.sort(key=lambda c: c[0])
    return chosen

def timecode(sec, fps):
    total = int(round(sec * fps))
    ff = total % int(round(fps))
    s = total // int(round(fps))
    return f'{s // 3600:02d}:{s // 60 % 60:02d}:{s % 60:02d}:{ff:02d}'

def build_results(words, chosen, pad, fps):
    results = []
    for i, size, entry, score in chosen:
        span = words[i:i + size]
        start = max(0.0, span[0].start - pad)
        end = span[-1].end + pad
        results.append({'start': round(start, 3), 'end': round(end, 3), 'start_tc': timecode(start, fps), 'end_tc': timecode(end, fps), 'detected': ' '.join((w.raw for w in span)), 'blacklist_entry': entry.text, 'score': round(score, 3)})
    return results
