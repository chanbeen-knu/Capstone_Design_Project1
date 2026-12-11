import { visibleAnswer } from './visibleAnswer';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import './answerReview.css';

const categories = {
  incorrect: '✕ 사실 오류', unsupported: '! 근거 부족', incomplete: '△ 답변 불충분',
  unverifiable: '? 검증 불가', verified: '✓ 검증 완료',
};

export const ReviewContext = createContext(null);

function anonymous(message) {
  const { block, metadata } = message;
  const items = block?.items || [];
  const cases = message.retrieved_cases?.items || (block?.kind === 'cases' ? items : []);
  const sample = metadata?.retrieval?.case_codes || [];
  const codes = [...new Set([
    // Prioritize one source per action within the judge's evidence window.
    ...items.flatMap(item => item.case_codes?.slice(0, 1) || []),
    ...(message.explanation_sources || []).flatMap(line => line.codes),
    ...(message.comparison_codes || []), ...(message.evidence?.codes || []),
    ...items.flatMap(item => item.case_codes || []),
  ])];
  return {
    explanation: visibleAnswer(message),
    codes, sample, retrieved: sample.length > 0 && metadata.retrieval.method !== 'code',
    cards: cases.map(item => item.code).filter(Boolean),
    items: ['patterns', 'measures'].includes(block?.kind) ? items.map(item => item.text || item.name) : [],
    derived: block?.kind === 'patterns',
    rows: (block?.rows || []).map(({ label, count, percent }) => ({ label, count, percent })),
    heading: block?.heading || '',
    total: ['table', 'cases'].includes(block?.kind) ? block.total : null,
  };
}

export function TurnReview({ enabled, automatic, waiting, question, previous, replies, children }) {
  const pages = useRef(new Map());
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({});
  const ids = replies.map(reply => reply.id).join(',');
  const active = enabled && !waiting && ids && (automatic || attempt > 0);
  const payload = active ? JSON.stringify({
    question, history: previous.slice(-5).map(turn => turn.content), answers: replies.map(anonymous),
  }) : null;
  useEffect(() => {
    if (!payload || (state.ids === ids && state.attempt === attempt)) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/judge', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const { results } = await response.json();
        if (!controller.signal.aborted) {
          const reviews = results.map(result => result.findings ? {
            ...result, findings: result.findings.filter(f => Object.hasOwn(categories, f.category)),
          } : result);
          setState({ ids, results: reviews, attempt });
        }
      } catch {
        if (!controller.signal.aborted) setState({ ids, results: [], attempt });
      }
    }
    load();
    return () => controller.abort();
  }, [payload, ids, attempt, state]);
  const ready = state.ids === ids && state.attempt === attempt;
  return children(reply => {
    if (!enabled || reply.failed) return null;
    const index = replies.indexOf(reply);
    const result = ready ? state.results[index] || { status: 'error' } : null;
    return { id: reply.id, pages, result, pending: active && !ready, retry: () => setAttempt(n => n + 1) };
  });
}

export function useCasePage(cases, setPage, pageSize) {
  const review = useContext(ReviewContext);
  const pages = review?.pages.current;
  const id = review?.id;
  useEffect(() => {
    if (!pages) return;
    pages.set(id, code => {
      const index = cases.findIndex(row => row.code === code);
      if (index >= 0) setPage(Math.floor(index / pageSize));
    });
    return () => pages.delete(id);
  }, [id, pages, cases, setPage, pageSize]);
}

function jump(id) {
  const element = document.getElementById(id);
  if (!element) return;
  const details = element.closest('details');
  if (details) details.open = true;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export function useReviewMark(target) {
  const review = useContext(ReviewContext);
  const index = review?.result?.findings?.findIndex(f => f.category !== 'verified' &&
    f.locations.some(loc => loc.target === target));
  if (index == null || index < 0) return {};
  const finding = review.result.findings[index];
  return {
    id: review.id + '-target-' + target, 'data-review': finding.category, tabIndex: 0,
    title: categories[finding.category] + ' · ' + finding.reason,
    onClick: () => jump(review.id + '-finding-' + index),
    onKeyDown: e => { if (e.key === 'Enter') jump(review.id + '-finding-' + index); },
  };
}

export function ReviewText({ text, target = 'explanation', children }) {
  const review = useContext(ReviewContext);
  const marks = [];
  review?.result?.findings?.forEach((finding, index) => {
    if (finding.category === 'verified') return;
    for (const loc of finding.locations) {
      if (loc.target === target && loc.quote && text.slice(loc.start, loc.start + loc.quote.length) === loc.quote)
        marks.push({ ...loc, index, category: finding.category });
    }
  });
  if (!marks.length) return children;
  const parts = [];
  let end = 0;
  for (const mark of marks.sort((a, b) => a.start - b.start)) {
    if (mark.start < end) continue;
    parts.push(text.slice(end, mark.start));
    const label = categories[mark.category];
    parts.push(<button key={mark.start} type="button" data-review={mark.category}
      className="review-mark" id={review.id + '-mark-' + mark.index + '-' + mark.start}
      title={label} aria-label={label + ' ' + mark.quote}
      onClick={() => jump(review.id + '-finding-' + mark.index)}>{mark.quote}<sup>{label[0]}</sup></button>);
    end = mark.start + mark.quote.length;
  }
  return <span className="review-prose">{parts}{text.slice(end)}</span>;
}

export default function AnswerReview({ onLocateItem }) {
  const review = useContext(ReviewContext);
  if (!review) return null;
  const { id, result, pending, retry } = review;
  if (pending) return <p role="status" className="review-status">건설업 원자료와 대조하고 있어요…</p>;
  if (!result || result.status === 'error') return <div className="review-status">
    {result && '검증을 완료하지 못했어요. '}
    <button type="button" className="secondary-button" onClick={retry}>{result ? '다시 검증' : '이 질문 검증'}</button>
  </div>;
  const entries = Object.entries(categories).filter(([key]) => result.summary[key]);
  return <section className="answer-card review-panel">
    <h3>AI 답변 검증</h3>
    <div className="review-counts">{entries.length ? entries.map(([key, label]) =>
      <span data-review={key} key={key}>{label} {result.summary[key]}</span>) : '판정 가능한 주장이 없어요.'}</div>
    {result.findings.map((finding, i) => {
      if (finding.category === 'verified') return null;
      const evidence = result.sources.filter(row => finding.evidence.cases.includes(row.code));
      return <div className="review-finding" key={i} tabIndex={-1} id={id + '-finding-' + i}>
        <strong>{categories[finding.category]}</strong>
        {finding.locations.map(({ target, quote, start }, j) => {
          if (start == null && target === 'explanation') return null;
          const anchor = start == null ? id + '-target-' + target : id + '-mark-' + i + '-' + start;
          function locate() {
            if (target.startsWith('case:')) {
              review.pages.current.get(id)?.(target.slice(5));
              requestAnimationFrame(() => jump(anchor));
            } else if (target.startsWith('item:')) {
              onLocateItem(Number(target.slice(5)));
              requestAnimationFrame(() => jump(anchor));
            } else jump(anchor);
          }
          return <button className="review-return" key={j} type="button" onClick={locate}>
            {quote || (target.startsWith('case:') ? target.slice(5) : '해당 항목')} ↑</button>;
        })}
        <p>{finding.reason}</p>
        {finding.actual != null && <small>답변값 {finding.actual} · 검증값 {finding.expected}</small>}
        {finding.suggestion && <p>수정 제안 · {finding.suggestion}</p>}
        {finding.evidence.filters?.length > 0 && <small>{finding.evidence.filters.join(' · ')}</small>}
        {!!evidence.length && <details><summary>근거 사례 보기</summary>{evidence.map(row =>
          <div key={row.code}><b>{row.code}</b> · {row.sheet} {row.row}행
            <p>{row.unit_work} · {row.object} · {row.accident}</p><p>{row.summary}</p>
            <p>유발요인 · {row.hazard}</p><p>예방대책 · {row.measures}</p>
          </div>)}</details>}
      </div>;
    })}
  </section>;
}
