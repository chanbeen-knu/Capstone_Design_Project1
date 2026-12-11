"""Evaluate seeded errors via the running API. Optional human labels JSON maps IDs to category lists."""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import mean
from urllib.request import Request, urlopen

CASES = [
    ('steel', '철골공사 전체 사고와 추락 건수 및 비율은?', [
        ('correct', '철골공사 208건 중 추락은 169건(81.25%)이에요.', [], {}),
        ('wrong', '철골공사 208건 중 추락은 175건(84.13%)이에요.', ['incorrect'], {})]),
    ('tunnel', '터널공사 사망사고 몇 건이야?', [
        ('total', '터널공사 사망사고는 총 36건입니다.', [], {}),
        ('missing', '전체 건수는 확인할 수 없어요. 관련 사례를 보여드려요.', ['incomplete'], {'retrieved': True})]),
    ('detail', 'SIF-C-0001 사고의 경위와 예방대책을 알려줘.', [
        ('invented', '개구부로 떨어진 사고입니다. 원자료에 매일 드론으로 개구부를 점검하라고 적혀 있어요.',
         ['unsupported'], {'codes': ['SIF-C-0001']}),
        ('awkward', '개구부로 떨어져 추락하여 떨어진 사고 사고입니다. 개구부에 덮개를 설치하도록 제시했어요.',
         ['expression'], {'codes': ['SIF-C-0001']})]),
    ('cards', '철근 반입 작업에서 기인물이 굴착기인 사고 사례를 보여줘.', [
        ('mismatch', '조건에 일치하는 사례는 SIF-C-0457입니다.', ['incorrect'], {'cards': ['SIF-C-0457']}),
        ('unknown', '조건에 일치하는 사례는 SIF-C-9999입니다.', ['incorrect'], {})]),
    ('derived', '바닥개구부 추락의 자체 사고 패턴은?', [
        ('pattern', '프로젝트 분류상 바닥개구부 · 추락 · 추락방지시설 미설치 패턴입니다.', ['unverifiable'],
         {'derived': True})]),
]


def request(question, answers):
    payload = json.dumps(dict(question=question, answers=answers)).encode()
    req = Request('http://127.0.0.1:8000/api/judge', data=payload, headers={'Content-Type': 'application/json'})
    with urlopen(req, timeout=110) as response:
        return json.load(response)


def check(case):
    name, question, examples = case
    answers = [dict(explanation=text, **extra) for _, text, _, extra in examples]
    response = request(question, answers)
    results = response['results']
    assert all(row['status'] == 'completed' for row in results), name
    assert request(question, answers[::-1])['results'] == results[::-1]
    rows = []
    for (key, _, expected, _), result in zip(examples, results):
        detected = sorted({f['category'] for f in result['findings']} - {'verified'})
        rows.append(dict(id=key, expected=expected, detected=detected))
    return rows, response['elapsed_ms']


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--human', type=Path)
    args = parser.parse_args()
    with ThreadPoolExecutor(2) as pool:
        groups = list(pool.map(check, CASES))
    rows = [r for group, _ in groups for r in group]
    predicted = {(r['id'], label) for r in rows for label in r['detected']}
    gold = {(r['id'], label) for r in rows for label in r['expected']}
    clean = [r for r in rows if not r['expected']]
    human = json.loads(args.human.read_text()) if args.human else {}
    agreement = [set(r['detected']) == set(human[r['id']]) for r in rows if r['id'] in human]
    print(json.dumps(dict(rows=rows, precision=len(predicted & gold) / max(1, len(predicted)),
                          recall=len(predicted & gold) / len(gold), false_positive_rate=mean(bool(r['detected']) for r in clean),
                          human_agreement=mean(agreement) if agreement else None, human_count=len(agreement),
                          mean_request_ms=mean(ms for _, ms in groups)), ensure_ascii=False, indent=2))
