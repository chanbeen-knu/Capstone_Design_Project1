"""Construction-only evidence store, built directly from the archive."""
import hashlib
import re
import sqlite3
import sys
import tempfile
from contextlib import closing
from functools import lru_cache
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1] / 'ontology'
sys.path.insert(0, str(ROOT))
from sif.read import read_workbook

BOOK = ROOT / 'SIF_20260401.xlsx'
COLUMNS = ROOT / 'config/columns.yaml'
FIELDS = {'work_type': '공종', 'task': '작업', 'unit_work': '단위작업', 'object': '기인물', 'accident': '재해종류'}
HEADINGS = {name: key for key, name in FIELDS.items()}


def normalize(value):
    value = re.sub(r'^\s*\d+(?:\.\d+)*\.?\s+', '', value)
    return re.sub(r'\s+', '', value).casefold()


def base(value):
    return normalize(re.sub(r'\([^()]*\)\s*$', '', value))


@lru_cache(maxsize=1)
def database():
    version = hashlib.sha256(b'judge-v1' + BOOK.read_bytes() + COLUMNS.read_bytes()).hexdigest()
    directory = Path(tempfile.gettempdir()) / 'safegori-judge'
    directory.mkdir(mode=0o700, exist_ok=True)
    path = directory / (version + '.sqlite')
    if not path.exists():
        records, _ = read_workbook(BOOK, yaml.safe_load(COLUMNS.read_text(encoding='utf-8')),
                                   sheets_to_read=['아카이브(건설업)'])
        rows = [(f"SIF-C-{int(r['serial']):04d}", r['wt'], r['w'], r['uw'], r['co'], r['at'],
                 r['summary'], r['hf'], r['ms'], r['sheet'], r['row']) for r in records if r['sector'] == 'C']
        if not rows:
            raise ValueError('건설업 원자료 없음')
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
            temp = Path(f.name)
        try:
            with closing(sqlite3.connect(temp)) as db, db:
                db.execute('CREATE TABLE cases(code TEXT PRIMARY KEY, work_type, task, unit_work, object, '
                           'accident, summary, hazard, measures, sheet, row INTEGER)')
                db.executemany('INSERT INTO cases VALUES(?,?,?,?,?,?,?,?,?,?,?)', rows)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return path


def select(where='1', values=()):
    with closing(sqlite3.connect(database().as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute('SELECT * FROM cases WHERE ' + where, values)]


@lru_cache(maxsize=1)
def catalog():
    rows = select()
    return {field: sorted({row[field] for row in rows if row[field]}) for field in FIELDS}


def resolve(field, term):
    if field == 'code':
        return [term] if re.fullmatch(r'SIF-C-\d{4}', term) else []
    values = catalog()[field]
    exact = [v for v in values if normalize(v) == normalize(term)]
    return exact or [v for v in values if base(v) == normalize(term)]


def by_codes(codes):
    if not codes:
        return []
    return select('code IN (' + ','.join('?' for _ in codes) + ')', list(codes))


def lookup(filters, operator):
    clauses, params, uncertain = [], [], []
    for item in filters:
        field, term = item.field, item.value
        if field == 'usage':
            clauses.append("(instr(replace(summary,' ',''),?) OR instr(replace(object,' ',''),?))")
            params.extend([normalize(term)] * 2)
            uncertain.append('장비 사용 여부는 개요의 문맥 확인이 필요해요.')
        elif field in FIELDS or field == 'code':
            matches = resolve(field, term)
            if len(matches) != 1:
                uncertain.append(f'“{term}”의 원자료 분류를 하나로 정할 수 없어요.')
                continue
            clauses.append(field + ' = ?')
            params.append(matches[0])
        else:
            uncertain.append(f'“{term}”은 원자료만으로 분류를 확정할 수 없어요.')
    connector = ' OR ' if operator == 'OR' else ' AND '
    return select(connector.join(clauses) or '1', params), uncertain
