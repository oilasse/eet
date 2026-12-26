#!/usr/bin/env python3
"""Build data/shortwave.json, the schedule behind TUNE, from EiBi's shortwave lists.

Usage: tools/mkschedule.py              fetch the current season and rebuild
       tools/mkschedule.py sked-b26.csv  rebuild from a file
       tools/mkschedule.py --if-changed  as the first, but leave the file alone if only its date differs

The lists are by Eike Bierwirth, http://www.eibispace.de/ (free to use and copy). Language and
transmitter-site names come from the copy of his README in tools/eibi/.
"""
import csv, datetime, io, json, pathlib, re, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data/shortwave.json'
README = ROOT / 'tools/eibi/README.TXT'
SOURCES = ['http://www.eibispace.de/dx/sked-{}.csv',
           'https://raw.githubusercontent.com/hoverboardhavoc/eibi-binary-table/main/eibi/sked-{}.csv']
SHORT = {'United Kingdom of Great Britain and Northern Ireland': 'UK', 'Russian Federation': 'Russia', 'United States of America': 'USA',
         'Korea, North': 'North Korea', 'Korea, South': 'South Korea', 'Brasil': 'Brazil'}
DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


def last_sunday(y, m):
    d = datetime.date(y, m, 31)
    return d - datetime.timedelta((d.weekday() + 1) % 7)


def season(d):
    if d < last_sunday(d.year, 3):
        return f'b{(d.year - 1) % 100:02d}'
    return f'a{d.year % 100:02d}' if d < last_sunday(d.year, 10) else f'b{d.year % 100:02d}'


def fetch(name):
    for url in SOURCES:
        try:
            req = urllib.request.Request(url.format(name), headers={'User-Agent': 'EET schedule import'})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if data.startswith(b'kHz'):
                print('from', url.format(name))
                return data
        except OSError as e:
            print('skipped', url.format(name), e)
    sys.exit('no source answered')


def plain(s):
    import unicodedata
    return unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().strip()


def section(text, start, end):
    a = text.rindex(start)
    return text[a:text.index(end, a) if end else None].splitlines()[1:]


COORD = re.compile(r"""(\d{1,2})([NS])(\d\d)(?:'(\d\d)["'])?-(\d{1,3})([EW])(\d\d)""")


def coord(s):
    m = COORD.search(s)
    if not m:
        return None
    lat, lon = int(m[1]) + int(m[3]) / 60, int(m[5]) + int(m[7]) / 60
    return round(-lat if m[2] == 'S' else lat, 1), round(-lon if m[6] == 'W' else lon, 1)


def codes():
    text = README.read_text(encoding='utf8')
    langs, countries, sites = {}, {}, {}
    for ln in section(text, '   I) Language codes.', '   II) Country codes.'):
        m = re.match(r'   (\S{1,3})\s+(\S.*)', ln)
        if m and m[1] != 'Numbers':
            langs[m[1]] = plain(re.split(r' ?[(\[:/,;]', m[2])[0])
    for ln in section(text, '   II) Country codes.', '   III) Target-area codes.'):
        m = re.match(r'   ([A-Z]{1,3})\s+(\S.*)', ln)
        if m:
            c = plain(re.split(r' ?[(\[]', m[2])[0])
            countries[m[1]] = SHORT.get(c, c)
    itu = None
    for ln in section(text, '   IV) Transmitter site codes.', 'US Air Force Messages'):
        m = re.match(r'   ([A-Z]{1,3}): (.*)', ln)
        if m:
            itu, rest = m[1], m[2]
        elif itu and re.match(r'        \S', ln):
            rest = ln.strip()
        else:
            continue
        at = coord(rest)
        m = re.match(r'([A-Za-z0-9]{1,2})-(.*)', rest)
        code, name = (m[1], m[2]) if m else ('', rest)
        c = COORD.search(name)
        name = plain(re.sub(r'\s*\([^)]*\)?', '', name[:c.start()] if c else name)).strip(' :,')
        name = re.sub(r' \d+ ?kW$| except$', '', name)
        sites.setdefault(itu, {}).setdefault(code, (name, at))
    return langs, countries, sites


def days(s):
    """EiBi's days column as (weekday bits with Monday 1, or 0 for daily; a note)."""
    if not s:
        return 0, ''
    if re.fullmatch('[1-7]+', s):
        return sum(1 << (int(c) - 1) for c in set(s)), ''
    m = re.fullmatch(r'(\d)\.(\w\w)', s)
    if m and m[2] in DAYS:
        return 1 << DAYS.index(m[2]), f'n{m[1]}'          # the nth one of the month
    if s == 'Last7':
        return 64, 'nL'
    m = re.fullmatch(r'(\d{1,2})(\w{3})', s)
    if m and m[2] in MONTHS:
        return 0, f'd{MONTHS.index(m[2]) + 1:02d}{int(m[1]):02d}'   # one date
    bits = 0
    for part in s.split(','):
        m = re.fullmatch(r'(\w\w)-(\w\w)', part)
        if m and m[1] in DAYS and m[2] in DAYS:
            i, j = DAYS.index(m[1]), DAYS.index(m[2])
            while True:
                bits |= 1 << i
                if i == j:
                    break
                i = (i + 1) % 7
        elif part and len(part) % 2 == 0 and all(part[k:k + 2] in DAYS for k in range(0, len(part), 2)):
            for k in range(0, len(part), 2):
                bits |= 1 << DAYS.index(part[k:k + 2])
        else:
            return 0, plain(s)[:6]                       # irr, alt, test, USB and so on
    return bits, ''


def mmdd(s):
    return int(s[2:]) * 100 + int(s[:2]) if re.fullmatch(r'\d{4}', s or '') else 0


def build(data, name):
    langs, countries, sites = codes()
    stations, places, rows, seen = {}, {}, [], set()
    used = set()
    for r in csv.reader(io.StringIO(data.decode('latin-1')), delimiter=';'):
        if len(r) < 11 or r[0].startswith('kHz'):
            continue
        khz, hours, day, itu, station, lang, target, site, keep, first, last = r[:11]
        kind = int(keep or 0) % 10
        if kind == 8 or kind == (5 if name[0] == 'b' else 4):   # inactive, or the other half of the year
            continue
        m = re.fullmatch(r'(\d{4})-(\d{4})', hours)
        if not m or not station:
            continue
        host, code = itu, site
        if site.startswith('/'):
            host, _, code = site[1:].partition('-')
        there = sites.get(host, {})
        place = there.get(code) if code else there.get('')
        at = (place and place[1]) or next((v[1] for v in there.values() if v[1]), None)   # else roughly, by country
        where = (place and place[0]) or ''
        country = countries.get(host, host)
        if host not in ('USA', 'HWA', 'ALS') or not where:
            where = f'{where}, {country}' if where and where != country else country
        bits, note = days(day)
        heard = re.fullmatch(r'\[(\d\d)(\d\d)\]', last or '')
        row = [float(khz) if '.' in khz else int(khz), int(m[1]), int(m[2]), bits,
               stations.setdefault(plain(station).replace('(m.ann.)', '(male voice)').replace('(f.ann.)', '(female voice)'), len(stations)), lang, target,
               places.setdefault((where, at), len(places)), note, mmdd(first), 0 if heard else mmdd(last),
               int(heard[2]) * 100 + int(heard[1]) if heard else 0]
        while row and row[-1] in (0, '') and len(row) > 8:
            row.pop()
        if json.dumps(row) in seen:
            continue
        seen.add(json.dumps(row))
        used.update(lang.split(','))
        rows.append(row)
    rows.sort(key=lambda x: (x[0], x[1]))
    if len(rows) < 3000:
        sys.exit(f'only {len(rows)} entries: not written')
    return {'season': name.upper(), 'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d'),
            'langs': {k: langs[k] for k in sorted(used) if k in langs}, 'countries': {k: v for k, v in countries.items() if any(r[6] == k for r in rows)},
            'stations': list(stations), 'places': [[n, *(at or ())] for n, at in places], 'rows': rows}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if args:
        name = re.search(r'sked-([ab]\d\d)', args[0], re.I)[1].lower()
        data = pathlib.Path(args[0]).read_bytes()
    else:
        name = season(datetime.datetime.now(datetime.timezone.utc).date())
        data = fetch(name)
    out = build(data, name)
    if '--if-changed' in sys.argv and OUT.exists():
        old = json.loads(OUT.read_text())
        if {**old, 'updated': ''} == {**json.loads(json.dumps(out)), 'updated': ''}:
            return print('unchanged')
    OUT.write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print(f"{out['season']}: {len(out['rows'])} entries, {OUT.stat().st_size // 1024} KB")


main()
