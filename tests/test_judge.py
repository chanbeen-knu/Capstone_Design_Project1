import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import judge
import judge_data as data


def query(field='work_type', value='철골공사'):
    return judge.Query(filters=[dict(field=field, value=value)], operator='AND',
                       requested=['건수'], intent='distribution', scope='corpus')


def check(question, text, **kwargs):
    return judge.verify(judge.Answer(explanation=text, **kwargs), question, *judge.context(question))[0]


class JudgeTests(unittest.TestCase):
    def test_source(self):
        rows = data.select()
        self.assertEqual(len(rows), 3459)
        self.assertTrue(all(r['code'].startswith('SIF-C-') and '건설업' in r['sheet'] for r in rows))
        self.assertEqual(len(judge.context(query(value='터널공사'))[0]), 36)

    def test_counts_percent_and_rounding(self):
        text = '철골공사 사고는 총 208건이며, 이 중 추락 사고는 175건으로 약 84.13%를 차지해요.'
        findings = check(query(), text)
        self.assertEqual([f['category'] for f in findings], ['verified', 'incorrect', 'incorrect'])
        self.assertEqual([f['expected'] for f in findings], [208, 169, 81.25])
        self.assertEqual([f['category'] for f in check(query(), '철골공사 208건 중 추락 169건(81.3%)')], ['verified'] * 3)

    def test_cases(self):
        q = query('unit_work', '철근 반입')
        q.filters.append(judge.Condition(field='object', value='굴착기'))
        self.assertEqual({r['code'] for r in judge.context(q)[0]}, {'SIF-C-0455','SIF-C-0461','SIF-C-0462'})
        results = check(q, 'SIF-C-9999', cards=['SIF-C-0457'])
        self.assertEqual([f['category'] for f in results], ['incorrect', 'incorrect'])

    def test_declared_sample(self):
        rows = data.select()
        sample = [r['code'] for r in rows if r['accident'] == '추락'][:4]
        sample += [r['code'] for r in rows if r['accident'] != '추락'][:6]
        findings = check(query(), '검색된 10건 중 추락은 4건(40%)입니다.', sample=sample, retrieved=True)
        self.assertEqual([f['category'] for f in findings], ['verified'] * 3 + ['incomplete'])
        self.assertEqual(check(query(), '전체 10건이에요.', sample=sample, retrieved=True)[0]['category'], 'incorrect')

    def test_invalid_table_and_ranking(self):
        findings = check(query(), '낙하가 가장 많아요.', heading='재해종류', total=200,
                         rows=[dict(label='추락', count=175, percent=84.13)])
        self.assertEqual([f['target'] for f in findings], ['total', 'row:0', 'explanation'])

    def test_unknown_and_derived(self):
        for q in [query('unknown', '안전대 미체결'), query('usage', '굴착기')]:
            self.assertEqual([r['category'] for r in check(q, '총 300건')], ['unverifiable'])
        self.assertEqual(check(query(), '같은 유형 88건', derived=True)[0]['category'], 'unverifiable')


class ModelTests(unittest.IsolatedAsyncioTestCase):
    async def test_anonymous_cache_and_order(self):
        judge.cache.clear()
        submission = judge.Submission(question='철골공사 몇 건?', answers=[dict(explanation='총 208건'),
                                                                        dict(explanation='총 175건')])
        with patch.object(judge, 'KEY', 'test'), patch.object(judge, 'generate', new_callable=AsyncMock) as call:
            call.side_effect = [query(), judge.Review(findings=[]), judge.Review(findings=[])]
            first = await judge.run_review(submission)
            submission.answers.reverse()
            self.assertEqual(await judge.run_review(submission), first[::-1])
            self.assertEqual(call.await_count, 3)
            self.assertEqual(first[1]['summary']['incorrect'], 1)
            self.assertNotIn('expression', first[1]['summary'])
            self.assertNotIn('expression', judge.Comment.model_json_schema()['properties']['category']['enum'])

    async def test_outage(self):
        judge.cache.clear()
        submission = judge.Submission(question='철골공사', answers=[dict(explanation='사고 기록')])
        with patch.object(judge, 'KEY', 'test'), patch.object(judge, 'generate', new_callable=AsyncMock) as call:
            call.side_effect = [query(), TimeoutError()]
            self.assertEqual(await judge.run_review(submission), [dict(status='error')])
