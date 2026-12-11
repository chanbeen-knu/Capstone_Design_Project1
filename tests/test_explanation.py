import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import explanation


class ExplanationTests(unittest.TestCase):
    def setUp(self):
        self.result = dict(agent='vector', intent='distribution', aggregation_scope='retrieved',
                           answer='기존 답변', block=dict(kind='table', heading='재해종류', total=1,
                           rows=[dict(label='추락', count=1, percent=100)]),
                           sources=[dict(code='SIF-C-0001', accident='추락', summary='개구부에 빠져 지하층 바닥으로 추락')],
                           metadata=dict(llm_calls=[], retrieval=dict(method='vector', evidence_count=1)))

    def test_only_cited_observations_and_server_counts_are_used(self):
        draft = explanation.Narrative(observations=[
            dict(source='A', quote='개구부에 빠져', text='개구부로 떨어졌어요.'),
            dict(source='A', quote='개구부에 빠져', text='90건이에요.'),
            dict(source='A', quote='자료에 없는 내용', text='없는 원인이에요.'),
        ])
        with patch('rag.structured', return_value=draft):
            explanation.enrich(None, None, '재해종류별 분포', self.result)
        self.assertEqual(self.result['explanation'], "검색된 1건 중 ‘추락’ 항목은 1건(100.00%)이에요. 개구부로 떨어졌어요.")
        self.assertEqual(self.result['explanation_sources'][0]['codes'], ['SIF-C-0001'])

    def test_failed_narration_preserves_answer(self):
        with patch('rag.structured', side_effect=TimeoutError), self.assertLogs('explanation'):
            explanation.enrich(None, None, '분포', self.result)
        self.assertEqual(self.result['answer'], '기존 답변')
        self.assertEqual(self.result['explanation'], '')
