import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import rag


def response(content, finish_reason='stop'):
    return SimpleNamespace(choices=[SimpleNamespace(
        message=SimpleNamespace(content=content), finish_reason=finish_reason)], usage=None)


class StructuredOutputTests(unittest.TestCase):
    def test_retry_reports_excess_citations(self):
        statement = dict(text='사고 사례입니다.', case_ids=['case'] * 10, quotes=['원문 구절'] * 10)
        client = Mock()
        client.chat.completions.create.side_effect = [
            response(json.dumps(dict(statements=[statement]))),
            response('{"statements": []}'),
        ]
        calls = []
        rag.structured(client, 'test', rag.Draft, '답변', {}, calls, 'answer')
        errors = calls[0]['validation_errors']
        self.assertEqual(errors[0]['loc'], ('statements', 0, 'case_ids'))
        retry = client.chat.completions.create.call_args.kwargs
        self.assertIn('case_ids', retry['messages'][-1]['content'])
        self.assertNotIn('input', errors[0])
        self.assertTrue(calls[1]['schema_valid'])

    def test_truncated_json_gets_larger_retry_budget(self):
        client = Mock()
        client.chat.completions.create.side_effect = [
            response('{"statements": [', 'length'), response('{"statements": []}')]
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

    def test_empty_results(self):
        result = self.ask(rag.Plan(intent='distribution'), [])
        self.assertIsNone(result['block'])
        self.assertEqual(result['aggregation_scope'], 'none')
        self.assertEqual(result['sources'], [])


if __name__ == '__main__':
    unittest.main()
