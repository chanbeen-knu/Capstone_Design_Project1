"""Run from the repository root. Uses configured chat/embedding APIs and local construction data."""
import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import main

QUESTIONS = [
    ('checklist', '단위작업이 철근 가공 및 운반인 사고 사례를 참고해서 작업 전 주의사항을 알려줘.'),
    ('checklist', '오늘 이동식 크레인을 사용해. 뭐 조심해야 해?'),
    ('measures', '비계 추락 사고의 공학적 대책만 알려줘.'),
    ('count', '터널공사 사망사고는 몇 건이야?'),
    ('count', '철골공사 사망사고는 총 몇 건이야?'),
    ('distribution', '철골공사 사고 중 추락은 몇 건이고 몇 퍼센트야?'),
    ('cause', '비계 추락 사고의 주요 원인은 뭐야?'),
    ('patterns', '건설업에서 가장 반복되는 사고 패턴은 뭐야?'),
    ('cases', '철근 반입 중 기인물이 굴착기인 사고 사례를 찾아줘.'),
    ('case_detail', 'SIF-C-0470 사고를 설명해줘.'),
    ('count', '기인물이 타워크레인이고 재해종류가 질식인 사고는 몇 건이야?'),
    ('unsupported', '오늘 우리 현장에서 사고가 발생할 확률은?'),
]


def run(job):
    turn, agent, (expected, question) = job
    start = perf_counter()
    record = dict(turn=turn, agent=agent, expected=expected, question=question)
    try:
        result = main.chat(main.ChatRequest(agent=agent, message=question))
        meta = result['metadata']
        record.update(status=result['status'], intent=result['intent'], narrative=meta.get('narrative'),
                      text=result.get('explanation') or result['answer'],
                      calls=[c['stage'] for c in meta['llm_calls']],
                      codes=[i['code'] for i in result.get('retrieved_cases', {}).get('items', [])],
                      sources=result.get('explanation_sources', []))
    except Exception as exc:
        record.update(error=type(exc).__name__, status_code=getattr(exc, 'status_code', None))
    return dict(record, seconds=round(perf_counter() - start, 2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repeat', type=int, default=3)
    parser.add_argument('--workers', type=int, default=3)
    args = parser.parse_args()
    jobs = [(turn, agent, q) for turn in range(args.repeat) for q in QUESTIONS for agent in ('ontology', 'vector')]
    with ThreadPoolExecutor(args.workers) as pool:
        for result in pool.map(run, jobs):
            print(json.dumps(result, ensure_ascii=False), flush=True)
