import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleAnswer } from '../src/components/visibleAnswer.js';

test('display and judge use the explanation with original text offsets', () => {
  for (const agent of ['ontology', 'vector']) {
    const explanation = '작업 전에 접지 상태를 확인하세요.';
    assert.equal(visibleAnswer({ agent, explanation, content: '기존 답변' }), explanation);
  }
});

test('legacy answers still hide redundant source markers and headings', () => {
  assert.equal(visibleAnswer({ agent: 'vector', content: '예방대책 [1] [2]' }), '예방대책');
  assert.equal(visibleAnswer({ intent: 'checklist', content: '점검하세요. 꼭 지킬 3가지예요.' }), '점검하세요.');
});
