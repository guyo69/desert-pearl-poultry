"""Reads the client's 17-23 Nov workbook and prints its rows, as written, as JSON
for supabase/oneoff/20261201_paper_17_23_nov.sql. Formula cells are left out
(null): the app writes those formulas itself. Constant formulas such as =24/30
are taken as their value.

usage: python3 -I scripts/paper_rows.py <book.xlsx> <recalculated copy.xlsx>
"""
import datetime as dt
import json
import re
import sys

import openpyxl

src, calc = sys.argv[1], sys.argv[2]
wf = openpyxl.load_workbook(src)                 # formulas
wv = openpyxl.load_workbook(calc, data_only=True)  # values

LOC = [(r'^Farm', 'FARM'), (r'^Tuala', 'TUALA'), (r'^(Lucky Summer|LS)', 'LUCKY'), (r'^Fedha', 'RAYAN'), (r'^Mobile', 'VAN')]


def loc_of(label):
    for pat, lid in LOC:
        if label and re.search(pat, str(label)):
            return lid
    return None


def day(v):
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    m = re.match(r'^(\d\d)/(\d\d)/(\d{4})', str(v or ''))
    return f'{m.group(3)}-{m.group(2)}-{m.group(1)}' if m else None


def cells(ws, wsv, r, ncol):
    out = []
    for c in range(1, ncol + 1):
        f = ws.cell(r, c).value
        v = wsv.cell(r, c).value
        if isinstance(f, str) and f.startswith('='):
            # a constant written as a formula (=24/30) is a figure; any reference is the app's to write
            out.append(v if re.fullmatch(r'=[\d.]+(/[\d.]+)?', f) else None)
        elif isinstance(v, dt.datetime):
            out.append(v.date().isoformat())
        else:
            out.append(v)
    return out


rows = []


def add(tab, section, seq, d, loc, house, vals):
    rows.append({'tab': tab, 'section': section, 'seq': seq, 'd': d, 'location_id': loc, 'house_id': house, 'cells': vals})


def sheet(name):
    return wf[name], wv[name]


# Combined Summary: the day labels (section 1), each location's notes and latest closing (2), channel labels (3)
ws, wsv = sheet('Combined Summary')
sec = 0
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d\. ', a):
        sec = int(a[0]); continue
    if a in (None, 'Total') or str(a).startswith(('Date', 'Location / Channel', 'Payment Channel')):
        continue
    if sec == 1:
        add('combined', 1, r, day(a), None, None, cells(ws, wsv, r, 10))
    elif sec == 2:
        add('combined', 2, r, None, loc_of(a), None, cells(ws, wsv, r, 8))
    elif sec == 3:
        add('combined', 3, r, None, loc_of(a), None, cells(ws, wsv, r, 7))

# Location Breakdown: each location's heading and its days
ws, wsv = sheet('Location Breakdown')
cur = None
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d\. ', a):
        cur = loc_of(re.sub(r'^\d\. ', '', a))
        add('breakdown', 0, r, None, cur, None, [a]); continue
    if day(a) and cur:
        add('breakdown', 1, r, day(a), cur, None, cells(ws, wsv, r, 14))

# Outlet Sales & Revenue: the daily payment lines and the channel labels
ws, wsv = sheet('Outlet Sales & Revenue')
sec = 0
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d\. ', a):
        sec = int(a[0]); continue
    if sec == 1 and day(a):
        v = cells(ws, wsv, r, 9)
        add('sales', 1, r, day(a), loc_of(v[1]), None, v)
    elif sec == 2 and a and a != 'Total' and not str(a).startswith('Outlet / Channel'):
        add('sales', 2, r, None, loc_of(a), None, cells(ws, wsv, r, 7))

# Cracked Pricing & Valuation: the valuation rows (the benchmark comes from the app's prices)
ws, wsv = sheet('Cracked Pricing & Valuation')
sec = 0
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d\. ', a):
        sec = int(a[0]); continue
    if sec == 2 and day(a):
        v = cells(ws, wsv, r, 9)
        add('cracked', 2, r, day(a), loc_of(v[1]), None, v)

# Transfers & Reconciliation: the transfer log and the audit log
ws, wsv = sheet('Transfers & Reconciliation')
sec = 0
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d\. ', a):
        sec = int(a[0]); continue
    if sec == 1 and day(a):
        add('transfers', 1, r, day(a), loc_of(ws.cell(r, 2).value), None, cells(ws, wsv, r, 8))
    elif sec == 2 and a and not str(a).startswith('Date'):
        m = re.match(r'^(\d\d)(?:–\d\d)?/(\d\d)/(\d{4})', str(a))
        d = f'{m.group(3)}-{m.group(2)}-{m.group(1)}' if m else None
        add('transfers', 2, r, d, None, None, cells(ws, wsv, r, 7))

# House Flock & Production: bird stock, feed and water, and the grading, per house per day
ws, wsv = sheet('House Flock & Production')
kind = None
for r in range(1, ws.max_row + 1):
    a = ws.cell(r, 1).value
    if isinstance(a, str) and re.match(r'^\d+\. ', a):
        kind = 1 if 'Bird Stock' in a else 2; continue
    if day(a):
        h = {'House I': 'A', 'House II': 'B'}.get(ws.cell(r, 2).value)
        add('house', kind, r, day(a), None, h, cells(ws, wsv, r, 11 if kind == 1 else 10))

json.dump(rows, sys.stdout, ensure_ascii=False, indent=None)
