"""Generate the first chat paragraph from the same evidence as the displayed cards."""
import logging
import re
from time import perf_counter

from pydantic import BaseModel, Field

import graph
import narrative_prompts
import ontology_chat
import rag


class Sentence(BaseModel):
    role: str
    text: str = Field(min_length=1, max_length=180)
    source_ids: list[str] = Field(min_length=1, max_length=5)
    quotes: list[str] = Field(min_length=1, max_length=5)


class Narrative(BaseModel):
    sentences: list[Sentence] = Field(max_length=4)


def retrieval_note(result):
    method = result['metadata']['retrieval']['method']
    if result['intent'] == 'case_detail':
        return '사례 번호로 건설업 원문 기록을 조회했어요.'
    if method == 'neo4j':
        if result['block']['kind'] == 'patterns':
            return '기인물·재해종류·유발요인으로 묶인 사고 패턴을 조회했어요.'
        return '건설업 전체 기록에서 조회 조건에 연결된 사고를 찾았어요.'
    n = result['metadata']['retrieval']['evidence_count']
    if method == 'snapshot':
        return f'앞서 검색한 {n}건을 그대로 사용했어요.'
    return f'질문과 의미가 가까운 건설업 사고 기록 {n}건을 살펴봤어요.'


def numeric(result, kind):
    block = result['block']
    total = block['total']
    vector = result['agent'] == 'vector'
    subject = result['metadata'].get('subject', '건설업')
    if kind == 'count':
        if vector:
            return f'관련 사례 {total:,}건을 검색했어요. 검색 결과만으로는 전체 사망사고 건수를 확인할 수 없어요.'
        return f'‘{subject}’에 해당하는 사망사고는 총 {total:,}건이에요.'
    if block['kind'] != 'table':
        return result['answer']
    rows = sorted(block['rows'], key=lambda row: -row['count'])
    scope = f'검색된 사례 {total:,}건' if vector else f'‘{subject}’ 사망사고 {total:,}건'
    focus = result['metadata'].get('search_plan', {}).get('focus')
    target = next((r for r in rows if r['label'] == focus), None)
    if target:
        text = f"{scope} 중 ‘{focus}’ 항목은 {ontology_chat.pct(target)}이에요."
    elif focus:
        text = f"{scope}의 집계표에서 ‘{focus}’ 항목을 확인할 수 없어요."
    else:
        text = f"{scope} 중 " + ontology_chat.leader(rows, total)
        if len(rows) > 1 and rows[0]['count'] > rows[1]['count']:
            text += f" 다음으로 ‘{rows[1]['label']}’ 항목은 {ontology_chat.pct(rows[1])}이에요."
    if block.get('grouped_total', total) > total:
        text += ' 한 사례가 여러 항목에 포함될 수 있어요.'
    if vector:
        text += ' 검색 결과 안에서만 계산한 비율이에요.'
    return text


def records(result, kind):
    block = result['block']
    if result['agent'] == 'vector':
        rows = result.get('sources', [])
        if kind == 'cause' and block['kind'] == 'table' and block['heading'] == '유발요인 원문':
            label = block['rows'][0]['label']
            return [r for r in rows if (r.get('hazard') or '').strip() == label]
        return rows[:10]
    if kind == 'patterns':
        query, params = ontology_chat.case_set(result['conditions'], result['summary_terms'])
        return graph.run(query + ' MATCH (c)-[:BELONGS_TO]->(:AccidentPattern {id:$pid}) WITH DISTINCT c '
                         + ontology_chat.CASES, **params, pid=block['items'][0]['id'], skip=0, limit=3)
    if kind == 'cause':
        conditions = dict(result['conditions'])
        if 'hazard' not in conditions and block['heading'].startswith('유발요인'):
            conditions['hazard'] = [block['rows'][0]['id']]
        return ontology_chat.cases(conditions, result['summary_terms'])
    return result.get('sources', [])


def evidence_for(result, kind):
    if kind in ('checklist', 'measures'):
        items = result['block']['items']
        if kind == 'checklist':
            items = items[:rag.CHECKLIST_PREVIEW]
        return {f'M{i}': (dict(text=item['text']), item['case_codes'])
                for i, item in enumerate(items, 1) if item.get('case_codes')}
    fields = ['summary', 'work', 'object', 'accident', 'hazard']
    if kind == 'case_detail':
        fields.append('measures')
    return {f'C{i}': ({k: (row.get(k) or '')[:800] for k in fields}, [row['code']])
            for i, row in enumerate(records(result, kind), 1)
            if row['code'].startswith('SIF-C-') and (kind != 'case_detail' or i == 1)}


def conclusion(result, kind):
    if kind in ('checklist', 'measures', 'case_detail'):
        return ''
    if result['agent'] == 'ontology':
        if kind == 'cause' and result['block']['heading'].startswith('유발요인') and 'hazard' not in result['conditions']:
            top = result['block']['rows'][0]
            return f"‘{result['metadata']['subject']}’ 사망사고 {result['block']['total']}건 중 ‘{top['label']}’ 항목이 {ontology_chat.pct(top)}로 가장 많아요."
        return result['answer']
    if kind == 'cases':
        return f"관련 사례 {result['block']['total']}건을 유사도순으로 찾았어요. 일부는 요청 조건과 다를 수 있어요."
    if kind == 'cause' and result['block']['kind'] == 'table' and result['block']['heading'] == '유발요인 원문':
        return '검색된 사례의 유발요인 원문을 기준으로 살펴봤어요.'
    return result['answer']


def validated(draft, kind, evidence):
    lines = []
    for sentence in draft.sentences:
        text = sentence.text.strip()
        keys = sentence.source_ids
        role = narrative_prompts.RULES[kind][0]
        prevention = kind == 'case_detail' and sentence.role == 'prevention'
        if sentence.role != role and not (prevention and lines):
            continue
        if kind == 'case_detail':
            text = re.sub(r'^\d{4}년(?:\s*\d{1,2}월경?)?\s*', '', text)
        if not text or re.search(r'\d|%|전체|모든|대부분|대표 사례|[A-Z] 사례', text):
            continue
        if re.search(r'(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*건(?:이에요|입니다|이|을|은|씩|으로|\s)', text):
            continue
        if kind in ('checklist', 'measures') and re.search(r'사례|사망했|발생했|예를 들어', text):
            continue
        if kind == 'checklist' and not re.search(r'세요|해야|해요|필요해', text):
            continue
        if len(keys) != len(sentence.quotes) or any(k not in evidence for k in keys):
            continue
        if kind == 'patterns' and len({code for k in keys for code in evidence[k][1]}) < 2:
            continue
        def cited(key, quote):
            fields = evidence[key][0]
            values = [fields['measures']] if prevention else fields.values()
            return any(rag.valid_quote(value, quote) for value in values)
        if not all(cited(k, quote) for k, quote in zip(keys, sentence.quotes)):
            continue
        if any(line['text'] == text for line in lines):
            continue
        codes = list(dict.fromkeys(code for k in keys for code in evidence[k][1]))
        lines.append(dict(text=text, codes=codes, role=sentence.role))
        if len(lines) == (4 if kind == 'case_detail' else 2):
            break
    return lines


def fallback(kind, evidence):
    if not evidence:
        return []
    entries = list(evidence.values())
    if kind in ('checklist', 'measures'):
        prefix = '작업 전에 확인할 사항은' if kind == 'checklist' else '기록에 제시된 예방대책은'
        actions = '”, “'.join(fields['text'].strip() for fields, _ in entries[:2])
        codes = list(dict.fromkeys(c for _, refs in entries[:2] for c in refs))
        return [dict(text=f'{prefix} “{actions}”입니다.', codes=codes)]
    fields, codes = entries[0]
    if kind in ('cases', 'case_detail') and fields['summary']:
        lines = [dict(text=fields['summary'], codes=codes)]
        return lines
    if kind == 'cause' and fields['hazard']:
        return [dict(text=f"사례에 기록된 유발요인은 “{fields['hazard']}”입니다.", codes=codes)]
    return []


def enrich(client, model, question, result):
    if not result.get('block'):
        return
    started = perf_counter()
    meta = result['metadata']
    kind = result['intent']
    if kind in ('distribution', 'cause') and meta.get('search_plan', {}).get('count_only'):
        kind = 'count'
    info = dict(type=kind, generator='server', fallback=False, accepted_sentences=0, rejected_sentences=0)
    meta['narrative'] = info
    result['retrieval_note'] = retrieval_note(result)
    lines = []
    evidence = {}
    lead = result['answer']
    try:
        if kind in ('count', 'distribution'):
            lead = numeric(result, kind)
        else:
            lead = conclusion(result, kind)
            evidence = evidence_for(result, kind)
            if evidence and (kind != 'patterns' or len(evidence) >= 2):
                payload = dict(question=question, conclusion=lead, evidence={k: v[0] for k, v in evidence.items()})
                draft = rag.structured(client, model, Narrative, narrative_prompts.prompt(kind),
                                       payload, meta['llm_calls'], 'explanation')
                lines = validated(draft, kind, evidence)
                info.update(accepted_sentences=len(lines), rejected_sentences=len(draft.sentences) - len(lines))
                if lines:
                    info['generator'] = 'llm'
    except Exception:
        logging.getLogger(__name__).warning('Chat explanation unavailable', exc_info=True)
    if not lines and kind not in ('count', 'distribution'):
        info['fallback'] = True
        lines = fallback(kind, evidence)
    if kind == 'case_detail' and evidence and not any(line.get('role') == 'prevention' for line in lines):
        fields, codes = next(iter(evidence.values()))
        actions = [s.strip() for s in re.split(r'[▶●▪]', fields['measures']) if s.strip()]
        if actions:
            lines.append(dict(text=f'기록된 예방대책은 “{actions[0]}”입니다.', codes=codes, role='prevention'))
    text = ' '.join(filter(None, [lead, *(line['text'] for line in lines)])) or result['answer']
    for notice in meta.get('notices', []):
        if notice not in text:
            text += ' ' + notice
    result.update(explanation=text, explanation_sources=lines)
    meta['explanation_ms'] = info['elapsed_ms'] = round((perf_counter() - started) * 1000)
