import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import explanation
import rag


def response(kind, block, agent='vector', **extras):
    return dict(intent=kind, agent=agent, block=block, answer='기본 안내', conditions={}, summary_terms=[],
                metadata=dict(subject='철골공사', search_plan={}, llm_calls=[],
                              retrieval=dict(method='vector' if agent == 'vector' else 'neo4j', evidence_count=10)),
                **extras)


def sentence(role, text, keys, quotes):
    return dict(role=role, text=text, source_ids=keys, quotes=quotes)


class ExplanationTests(unittest.TestCase):
    def setUp(self):
        self.table = dict(kind='table', heading='재해종류', total=208, rows=[
            dict(label='추락', count=169, percent=81.25), dict(label='기타', count=39, percent=18.75)])
        self.actions = dict(kind='measures', items=[
            dict(text='누전차단기 설치 확인', case_codes=['SIF-C-0466']),
            dict(text='금속제 외함 접지 실시', case_codes=['SIF-C-0487'])])
        self.row = dict(code='SIF-C-0470', summary='철근다발이 신호 작업자를 강타', measures='운반구 적합성 확인')

    def test_count_and_distribution_do_not_call_model(self):
        with patch('rag.structured') as model:
            for agent in ('ontology', 'vector'):
                for count in (True, False):
                    block = dict(kind='cases', total=10) if count and agent == 'vector' else self.table
                    result = response('distribution', block, agent)
                    result['metadata']['search_plan'] = dict(count_only=count)
                    explanation.enrich(None, None, '', result)
                    text = result['explanation']
                    if count:
                        self.assertIn('총 208건' if agent == 'ontology' else '전체 사망사고 건수를 확인할 수 없어요', text)
                        self.assertNotIn('%', text)
                    else:
                        self.assertIn('169건(81.25%)', text)
                        self.assertEqual('검색된 사례' in text, agent == 'vector')
            model.assert_not_called()

    def test_focus_ties_overlap(self):
        result = response('distribution', self.table, 'ontology')
        result['metadata']['search_plan']['focus'] = '기타'
        self.assertIn('39건', explanation.numeric(result, 'distribution'))
        result['metadata']['search_plan'].clear()
        self.table['rows'][1].update(count=169, percent=81.25)
        self.table['grouped_total'] = 338
        text = explanation.numeric(result, 'distribution')
        for word in ['추락', '기타', '여러 항목']:
            self.assertIn(word, text)

    def test_only_checklist_preview_is_narrated(self):
        block = dict(kind='measures', items=self.actions['items'] * 5)
        for kind, size in [('checklist', 3), ('measures', 10)]:
            result = response(kind, block)
            self.assertEqual(len(explanation.evidence_for(result, kind)), size)
            self.assertEqual(len(block['items']), 10)

    def test_shared_checklist_and_multiple_sources(self):
        draft = explanation.Narrative(sentences=[
            sentence('example', '사고가 발생했어요.', ['M1'], ['누전차단기']),
            sentence('action', '추가 조치를 확인하세요.', ['M3'], ['없는 조치입니다']),
            sentence('action', '누전차단기 설치와 금속제 외함 접지를 확인하세요.', ['M1', 'M2'],
                     ['누전차단기', '금속제 외함'])])
        for agent in ('vector', 'ontology'):
            result = response('checklist', self.actions, agent)
            with patch('rag.structured', return_value=draft):
                explanation.enrich(None, None, '작업 전 주의사항', result)
            self.assertEqual(result['explanation'], draft.sentences[2].text)
            self.assertEqual(result['explanation_sources'][0]['codes'], ['SIF-C-0466', 'SIF-C-0487'])
            self.assertEqual(result['metadata']['narrative']['rejected_sentences'], 2)

    def test_timeout_and_invalid_citations_preserve_actions_and_notices(self):
        for kind in ('checklist', 'measures'):
            result = response(kind, self.actions)
            result['metadata']['notices'] = ['조건을 넓혔어요.']
            with patch('rag.structured', side_effect=TimeoutError), self.assertLogs('explanation'):
                explanation.enrich(None, None, '', result)
            self.assertIn('누전차단기', result['explanation'])
            self.assertIn('조건을 넓혔어요.', result['explanation'])
            self.assertTrue(result['metadata']['narrative']['fallback'])
            self.assertNotIn('대표 사례', result['explanation'])

    def test_case_detail_cannot_use_other_cases(self):
        result = response('case_detail', dict(kind='cases', total=1), sources=[self.row])
        draft = explanation.Narrative(sentences=[
            sentence('example', '다른 사고였어요.', ['C2'], ['철근다발이']),
            sentence('example', '철근다발이 신호 작업자를 강타했어요.', ['C1'], ['철근다발이']),
            sentence('prevention', '임의 조치를 취하세요.', ['C1'], ['철근다발이'])])
        with patch('rag.structured', return_value=draft):
            explanation.enrich(None, None, '', result)
        self.assertTrue(result['explanation'].startswith(draft.sentences[1].text))
        self.assertIn('운반구 적합성 확인', result['explanation'])
        self.assertNotIn('임의 조치', result['explanation'])

    def test_pattern_comparison_needs_distinct_sources(self):
        draft = explanation.Narrative(sentences=[
            sentence('comparison', '반복됐어요.', ['C1', 'C1'], ['철근다발이'] * 2)])
        self.assertFalse(explanation.validated(draft, 'patterns', {'C1': (self.row, [self.row['code']])}))

    def test_cause_uses_top_hazard(self):
        self.table['heading'] = '유발요인'
        self.table['rows'][0]['id'] = 'HF:추락방지시설 미설치'
        result = response('cause', self.table, 'ontology')
        with patch('ontology_chat.cases', return_value=[]) as cases:
            explanation.records(result, 'cause')
        cases.assert_called_once_with(dict(hazard=['HF:추락방지시설 미설치']), [])

    def test_count_overrides_spurious_group(self):
        plan = rag.Plan(intent='distribution', group_by='accident')
        with patch('rag.structured', return_value=plan):
            parsed = rag.classify(None, None, '기인물이 타워크레인이고 재해종류가 질식인 사고는 몇 건이야?', [], [])
        self.assertTrue(parsed.count_only)
        self.assertIsNone(parsed.group_by)

    def test_case_count_is_not_repeated_by_model(self):
        draft = explanation.Narrative(sentences=[
            sentence('example', '세 건이에요.', ['C1'], ['철근다발이']),
            sentence('example', '철근다발이 떨어졌어요.', ['C1'], ['철근다발이'])])
        result = response('cases', dict(kind='cases', total=10), sources=[self.row])
        with patch('rag.structured', return_value=draft):
            explanation.enrich(None, None, '사례를 알려줘', result)
        self.assertNotIn('세 건', result['explanation'])
        self.assertIn('철근다발이 떨어졌어요.', result['explanation'])

    def test_target_is_not_denominator(self):
        plan = rag.Plan(intent='distribution', terms=['철골공사', '추락'], count_only=True)
        with patch('rag.structured', return_value=plan):
            parsed = rag.classify(None, None, '철골공사 사고 중 추락은 몇 건이고 몇 퍼센트야?', [], [])
        self.assertEqual((parsed.terms, parsed.focus, parsed.group_by, parsed.count_only),
                         (['철골공사'], '추락', 'accident', False))
