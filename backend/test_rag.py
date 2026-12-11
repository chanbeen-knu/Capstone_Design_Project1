import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

import rag


def response(content, finish_reason='stop'):
    return SimpleNamespace(choices=[SimpleNamespace(
        message=SimpleNamespace(content=content), finish_reason=finish_reason)], usage=None)


class StructuredOutputTests(unittest.TestCase):
    def test_retry_reports_excess_citations(self):
        client = Mock()
        client.chat.completions.create.side_effect = [
            response(json.dumps(dict(measure_ids=['M1'] * 11))),
            response('{"measure_ids": []}'),
        ]
        calls = []
        rag.structured(client, 'test', rag.Draft, '답변', {}, calls, 'answer')
        errors = calls[0]['validation_errors']
        self.assertEqual(errors[0]['loc'], ('measure_ids',))
        retry = client.chat.completions.create.call_args.kwargs
        self.assertIn('measure_ids', retry['messages'][-1]['content'])
        self.assertNotIn('input', errors[0])
        self.assertTrue(calls[1]['schema_valid'])

    def test_truncated_json_gets_larger_retry_budget(self):
        client = Mock()
        client.chat.completions.create.side_effect = [
            response('{"measure_ids": [', 'length'), response('{"measure_ids": []}')]
        rag.structured(client, 'test', rag.Draft, '답변', {}, [], 'answer')
        self.assertEqual(client.chat.completions.create.call_args.kwargs['max_tokens'], 3600)

    def test_invalid_output_stops_after_two_attempts(self):
        client = Mock()
        client.chat.completions.create.return_value = response('invalid JSON')
        with self.assertRaises(rag.InvalidModelOutput):
            rag.structured(client, 'test', rag.Draft, '답변', {}, [], 'answer')
        self.assertEqual(client.chat.completions.create.call_count, 2)


class VectorAggregateTests(unittest.TestCase):
    def setUp(self):
        self.docs = [dict(id=str(i), code=f'SIF-C-{i:04d}', accident=value, summary='건설업 사례')
                     for i, value in enumerate(['추락', '추락', ''], 1)]

    def ask(self, parsed, docs):
        with patch('rag.classify', return_value=parsed), patch('vector_index.retrieve', return_value=docs):
            return rag.answer(None, None, 'vector', '건설업 사고', [])

    def test_count_and_pattern_questions_show_ranked_examples(self):
        for parsed in [rag.Plan(intent='distribution', count_only=True), rag.Plan(intent='patterns')]:
            result = self.ask(parsed, self.docs)
            self.assertEqual(result['aggregation_scope'], 'none')
            self.assertEqual(result['block']['items'], self.docs)
            self.assertEqual(result['status'], 'limited')
            self.assertNotIn('3건', result['answer'])

    def test_distribution_uses_distinct_ids_and_includes_missing(self):
        result = self.ask(rag.Plan(intent='distribution'), self.docs + self.docs[:1])
        self.assertEqual(result['aggregation_scope'], 'retrieved')
        self.assertEqual(result['block']['total'], 3)
        self.assertEqual(result['block']['rows'], [
            dict(label='추락', count=2, percent=66.67), dict(label='미기재', count=1, percent=33.33)])

    def test_follow_up_reuses_order_without_embedding(self):
        result = self.ask(rag.Plan(intent='patterns'), self.docs)
        step = result['follow_ups'][0]
        with patch('vector_index.load_index', return_value=(self.docs[::-1], None)), patch(
                'vector_index.retrieve') as retrieve:
            answer = rag.answer(None, None, 'vector', step['label'], [], step['plan'])
            retrieve.assert_not_called()
        self.assertEqual(answer['sources'], self.docs)
        self.assertEqual(answer['block']['total'], 3)

    def test_similarity_preserves_order_and_scores_without_mutating_index(self):
        vectors = np.array([[0, 1], [1, 0], [-1, 0]], dtype=np.float32)
        with patch('vector_index.load_index', return_value=(self.docs, vectors)), patch(
                'vector_index.embed', return_value=np.array([[1, 0]])) as embed, patch(
                'rag.classify', return_value=rag.Plan(intent='cases')):
            first = rag.answer(None, None, 'vector', '건설업 사례', [])
            step = first['follow_ups'][0]
            follow = rag.answer(None, None, 'vector', step['label'], [], step['plan'])
            direct = rag.answer(None, None, 'vector', 'SIF-C-0001', [])
        embed.assert_called_once()
        self.assertEqual(first['similarity_results'], [
            dict(rank=1, code='SIF-C-0002', similarity=1),
            dict(rank=2, code='SIF-C-0001', similarity=0),
            dict(rank=3, code='SIF-C-0003', similarity=-1)])
        self.assertEqual(first['similarity_results'], follow['similarity_results'])
        self.assertEqual(first['retrieved_cases'], follow['retrieved_cases'])
        self.assertNotIn('similarity_results', direct)
        self.assertTrue(all('similarity' not in doc for doc in self.docs))

    def test_measure_selection_uses_only_originals_and_preserves_ranking(self):
        for item in self.docs:
            item['measures'] = '▶ 누전차단기 설치 확인\n▶ 금속제 외함 접지 실시'
        with patch('rag.structured', return_value=rag.Draft(measure_ids=['M2', 'M2', 'M999'])):
            result = self.ask(rag.Plan(intent='checklist'), self.docs)
        self.assertEqual(result['retrieved_cases']['items'], self.docs)
        self.assertEqual(result['measures'], [dict(id='M2', text='금속제 외함 접지 실시',
                                                   case_codes=[item['code'] for item in self.docs])])

    def test_checklist_and_measures_have_separate_limits(self):
        self.docs[0]['measures'] = '\n'.join(f'▶ 철근 운반 점검 항목 {i}' for i in range(10))
        draft = rag.Draft(measure_ids=[f'M{i}' for i in range(10, 0, -1)])
        for intent, limit in [('checklist', 10), ('measures', 6)]:
            with patch('rag.structured', return_value=draft):
                result = self.ask(rag.Plan(intent=intent), self.docs)
            self.assertEqual([item['id'] for item in result['block']['items']], draft.measure_ids[:limit])

    def test_empty_results(self):
        result = self.ask(rag.Plan(intent='distribution'), [])
        self.assertIsNone(result['block'])
        self.assertEqual(result['aggregation_scope'], 'none')
        self.assertEqual(result['sources'], [])


if __name__ == '__main__':
    unittest.main()
