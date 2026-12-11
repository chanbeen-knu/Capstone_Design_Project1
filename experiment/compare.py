"""Run construction retrieval and aggregation checks against the local chat API."""
import json
import sys
from collections import Counter
from pathlib import Path
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import vector_index


def post(path, **payload):
    request = Request('http://127.0.0.1:8000/api/' + path, data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json'})
    with urlopen(request, timeout=100) as response:
        result = json.load(response)
    if path == 'chat' and result.get('block'):
        assert result['explanation'] and result['retrieval_note']
        assert all(code.startswith('SIF-C-') for line in result['explanation_sources'] for code in line['codes'])
        print(payload['agent'], '설명 생성', result['metadata']['explanation_ms'], 'ms')
    return result


def top_ten(reply):
    block = reply['block']
    assert block['kind'] == 'cases'
    cases = block['items']
    if block.get('case_query') and len(cases) < min(10, block['total']):
        cases = cases + post('chat/cases', **block['case_query'], offset=len(cases))['items']
    return {item['code'] for item in cases[:10]}


def compare():
    docs = {row['code']: row for row in vector_index.load_index()[0]}
    gold = {code for code, row in docs.items()
            if row['work'] == '2.3.1 철근 반입' and row['object'].startswith('굴착기')}
    assert gold
    for agent in ('ontology', 'vector'):
        reply = post('chat', agent=agent, message='단위작업이 철근 반입이고 기인물이 굴착기인 사고 사례를 찾아줘.')
        found = top_ten(reply)
        print(agent, '정답 포함률@10', len(found & gold) / len(gold), '오포함', sorted(found - gold))

        count = post('chat', agent=agent, message='터널공사 사망사고 몇 건이야?')
        if agent == 'ontology':
            assert count['aggregation_scope'] == 'corpus'
            assert count['block']['total'] == sum(row['work_type'] == '9. 터널공사' for row in docs.values())
        else:
            assert count['aggregation_scope'] == 'none' and count['status'] == 'limited'
            follow = next(item for item in count['follow_ups'] if item['plan']['intent'] == 'distribution')
            subset = post('chat', agent=agent, message=follow['label'], plan=follow['plan'])
            assert subset['metadata']['retrieval']['case_codes'] == count['metadata']['retrieval']['case_codes']
        print(agent, '전체 건수', count['answer'])

        distribution = post('chat', agent=agent, message='철골공사 사고를 재해종류별로 보여줘.')
        block = distribution['block']
        if agent == 'vector':
            assert distribution['aggregation_scope'] == 'retrieved'
            rows = [docs[code] for code in set(distribution['metadata']['retrieval']['case_codes'])]
        else:
            assert distribution['aggregation_scope'] == 'corpus'
            rows = [row for row in docs.values() if row['work_type'] == '3. 철골공사']
        expected = Counter(row['accident'].strip() or '미기재' for row in rows)
        assert block['total'] == len(rows)
        assert {r['label']: r['count'] for r in block['rows']} == dict(expected.most_common(10))
        print(agent, '분포 검증 통과', len(rows), '건')


if __name__ == '__main__':
    compare()
