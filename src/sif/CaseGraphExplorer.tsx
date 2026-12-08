import { useEffect, useId, useRef, useState } from 'react';
import SelectBox from '../components/SelectBox';
import SifGraph from './SifGraph';
import { api } from './api';
import type { CaseItem, GraphData, SifNode } from './api';
import { attachCase, ontologyId } from './caseExpansion';
import type { CaseExpansion } from './caseExpansion';

interface Session {
  data: GraphData;
  cases: string[];
  expansion: CaseExpansion | null;
}

function Workspace({ initial, dark, persona }: { initial: GraphData; dark: boolean; persona: number }) {
  const [session, setSession] = useState<Session>(() => ({
    data: initial, cases: initial.nodes.filter(n => n.root).map(n => n.id), expansion: null,
  }));
  const [selected, setSelected] = useState<SifNode | null>(null);
  const relatedListId = useId();
  const [relatedCollapsed, setRelatedCollapsed] = useState(false);
  const [related, setRelated] = useState<CaseItem[] | null>(null);
  const [listError, setListError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<CaseItem | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [size, setSize] = useState({width:0, height:0});
  const host = useRef<HTMLDivElement>(null);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      setSize({width, height});
    });
    observer.observe(host.current!);
    return () => { observer.disconnect(); inFlight.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!selected || selected.root) return;
    const controller = new AbortController();
    api.nodeCases(selected.label, ontologyId(selected), null, 0, 5, {}, session.cases, controller.signal)
      .then(result => { if (!controller.signal.aborted) setRelated(result.items); })
      .catch(() => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [selected, session.cases, retry]);

  function choose(node: SifNode | null) {
    if (node?.id === selected?.id) return;
    inFlight.current?.abort();
    inFlight.current = null;
    setAdding(null);
    setAddError(null);
    setRelated(null);
    setListError(false);
    setRelatedCollapsed(false);
    setSelected(node);
  }

  async function append(item: CaseItem) {
    if (!selected || inFlight.current || session.cases.includes(item.id)) return;
    const anchor = selected;
    const controller = new AbortController();
    inFlight.current = controller;
    setAdding(item.id);
    setAddError(null);
    try {
      const graph = await api.caseGraph(item.id, controller.signal);
      if (controller.signal.aborted) return;
      if (!graph.nodes.some(n => n.id === ontologyId(anchor)) || !graph.nodes.some(n => n.root)) {
        throw new Error('공통 항목을 찾을 수 없습니다.');
      }
      setRelated(null);
      setRelatedCollapsed(true);
      setListError(false);
      setSession(current => ({
        ...attachCase(current.data, graph, anchor),
        cases: [...current.cases, item.id],
      }));
    } catch {
      if (!controller.signal.aborted) setAddError(item);
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setAdding(null);
      }
    }
  }

  function reset() {
    choose(null);
    setSession({ data: initial, cases: initial.nodes.filter(n => n.root).map(n => n.id), expansion: null });
    setCanvasKey(key => key + 1);
  }

  return <>
    <main className="sif-main">
      <div className="sif-toolbar">
        <strong>사례 그래프 탐색</strong>
        <span aria-live="polite">펼친 사례 {session.cases.length}건</span>
        {session.cases.length > 1 && <button className="case-explore-control" onClick={reset}>처음 사례만 보기</button>}
      </div>
      <div className="sif-content" ref={host}>
        {size.width > 0 && size.height > 0 && <SifGraph key={canvasKey} mode="case"
          data={session.data} expansion={session.expansion} width={size.width} height={size.height}
          persona={persona} dark={dark} selectedId={selected?.id} onNodeClick={choose} onBackgroundClick={() => choose(null)} showCameraControls />}
      </div>
    </main>
    <aside className="sif-detail case-explore-detail" aria-label="사례 탐색 상세">
      <SelectBox aria-label="그래프 항목 선택" value={selected?.id ?? ''}
        onChange={e => choose(session.data.nodes.find(n => n.id === e.target.value) ?? null)}>
        <option value="">그래프 항목 선택</option>
        {session.data.nodes.map(n => <option key={n.id} value={n.id}>{n.name}{!n.root && n.caseCode ? ` · ${n.caseCode}` : ''}</option>)}
      </SelectBox>
      {!selected ? <p>기인물, 유발요인 등의 점을 누르면 같은 항목을 공유하는 다른 사고사례를 볼 수 있습니다. 빈 공간을 누르면 선택이 해제됩니다.</p> : <>
        <h3>{selected.name}</h3>
        {selected.root ? <p>{selected.summary || '등록된 사고 개요가 없습니다.'}</p> : <>
          <h4>이 항목을 공유하는 사고사례</h4>
          {listError ? <p role="alert">관련 사례를 불러오지 못했습니다.{' '}
            <button onClick={() => { setListError(false); setRetry(retry + 1); }}>다시 시도</button>
          </p> : !related ? <p role="status">관련 사례를 불러오는 중…</p>
            : !related.length ? <p>추가로 펼칠 수 있는 관련 사례가 없습니다.</p>
            : <>
              <button className="case-explore-control case-related-toggle" aria-controls={relatedListId}
                aria-expanded={!relatedCollapsed} onClick={() => setRelatedCollapsed(value => !value)}>
                관련 사례 {related.length}건 {relatedCollapsed ? '보기' : '접기'}
              </button>
              <ul id={relatedListId} className={relatedCollapsed ? 'case-related-collapsed' : undefined}>{related.map(item => <li key={item.id}><button className="case-explore-result" disabled={!!adding}
              onClick={() => append(item)}>
              <strong>{item.code}{item.year ? ` · ${item.year}년` : ''}</strong>
              {item.summary && <span>{item.summary}</span>}
            </button></li>)}</ul></>}
          {adding && <p role="status">사례를 연결하는 중…</p>}
          {addError && <p role="alert">사례를 연결하지 못했습니다.{' '}
            <button onClick={() => append(addError)}>다시 시도</button></p>}
        </>}
      </>}
    </aside>
  </>;
}

export default function CaseGraphExplorer({ caseId, dark, persona }: {caseId:string; dark:boolean; persona:number}) {
  const [initial, setInitial] = useState<GraphData | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.caseGraph(caseId, controller.signal)
      .then(data => { if (!controller.signal.aborted) setInitial(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [caseId, retry]);
  if (initial) return <Workspace initial={initial} dark={dark} persona={persona} />;
  return <main className="sif-detail">
    {failed ? <p role="alert">시작 사례를 불러오지 못했습니다.{' '}
      <button onClick={() => { setFailed(false); setRetry(retry + 1); }}>다시 시도</button>
    </p> : <p role="status">시작 사례를 불러오는 중…</p>}
  </main>;
}
