import { useEffect, useMemo, useRef, useState } from 'react';
import ForceGraph2D from 'react-force-graph-2d';
import type { ForceGraphMethods } from 'react-force-graph-2d';
import { get, GROUP_COLOR } from './api';
import { layout, edgeLayer } from './wholeGraphLayout';
import type { Dot, Line, Overview, Scene } from './wholeGraphLayout';
import './wholeGraph.css';

const base = '/api/ontology/graph';
function caseParams(limit: number): Record<string, number> {
  return limit ? { case_limit: limit } : {};
}
type Selection = { kind: 'node'; item: Dot } | { kind: 'link'; item: Line };
type Props = Record<string, unknown>;
type Hit = { id: string; excerpt?: string };
const fields: Record<string,string> = { name:'이름', code:'번호', text:'내용', summary:'사고 개요', sector:'업종',
  year:'발생연도', origin:'출처', sources:'출처 목록', status:'상태', note:'메모', count:'건수', id:'식별 번호',
  role:'역할', raw_hf:'원문 유발요인', raw_co:'원문 기인물', raw_at:'원문 재해종류', sheet:'원본 시트', row:'원본 행',
  sectorCode:'업종 코드', legacyId:'이전 번호', archive:'자료집', accidentTypeSource:'재해종류 출처' };
function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.map(valueText).join(', ') || '없음';
  if (typeof value === 'boolean') return value ? '예' : '아니요';
  return value == null ? '없음' : String(value);
}

function useRead<T>(path: string | null, params: Record<string,string|number>, retry = 0, delay = 0) {
  const key = JSON.stringify([path, params, retry]);
  const [result, setResult] = useState<{key:string; data?:T; error?:boolean}>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      get<T>(path, params, controller.signal).then(data => setResult({key, data})).catch(() => {
        if (!controller.signal.aborted) setResult({key, error:true});
      });
    }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, delay]);
  return result?.key === key ? result : undefined;
}

function Retry({ onClick }: { onClick: () => void }) {
  return <div role="alert">데이터를 불러오지 못했습니다. <button onClick={onClick}>다시 시도</button></div>;
}

function Inspector({ caseLimit, selection, scene, names, select, close }: {
  caseLimit: number; selection: Selection; scene: Scene; names: Overview['relations']; select: (s:Selection)=>void; close:()=>void
}) {
  const [retry, setRetry] = useState(0);
  const [limit, setLimit] = useState(20);
  const result = useRead<Props>(base+'/detail/'+selection.kind, {id:selection.item.id, ...caseParams(caseLimit)}, retry);
  const props = result?.data;
  const node = selection.kind === 'node' ? selection.item : null;
  const link = selection.kind === 'link' ? selection.item : null;
  const source = link && scene.byId.get(link.source)!, target = link && scene.byId.get(link.target)!;
  const relName = (l:Line) => names[l.type] || l.type;
  const links = node ? scene.incident.get(node.id) ?? [] : [];
  const listing = (keys:string[]) => <dl>{keys.map(k => <div key={k}><dt>{fields[k] ?? k}</dt><dd>{valueText(props?.[k])}</dd></div>)}</dl>;
  const meaning: Record<string, string> = source && target ? {
    CAUSED_BY: `${source.name}에서 확인된 유발요인은 ‘${target.name}’입니다.`,
    HAS_MEASURE: `${source.name}에 제시된 예방대책은 ‘${target.name}’입니다.`,
    HAS_ACCIDENT_TYPE: `${source.name}의 재해종류는 ‘${target.name}’입니다.`,
    OCCURRED_DURING: `${source.name}은 ‘${target.name}’ 작업 중 발생했습니다.`,
    BROADER: `‘${target.name}’은 ‘${source.name}’의 상위 분류입니다.`,
  } : {};
  return <aside className="whole-detail" aria-label="선택한 항목 상세">
    <button className="whole-close" onClick={close} aria-label="상세 닫기">닫기</button>
    <small>{node?.kind ?? '연결 정보'}</small>
    <h3>{node?.name ?? relName(link!)}</h3>
    {link && source && target && <><p>{source.name} → {target.name}</p><p>{meaning[link.type] ?? `‘${source.name}’에서 ‘${target.name}’로 이어지는 ‘${relName(link)}’ 관계입니다.`}</p>
      {[source,target].map((n,i)=><button key={i} onClick={()=>select({kind:'node',item:n})}>{i ? '도착' : '출발'} · {n.name}</button>)}</>}
    {result?.error ? <Retry onClick={()=>setRetry(retry+1)}/> : !props ? <p role="status">속성을 불러오는 중…</p> : <>
      {listing(['summary','sector','year','text','origin','status','note','count'].filter(k => k in props))}
      <details><summary>모든 속성 ({Object.keys(props).length})</summary>{Object.keys(props).length ? listing(Object.keys(props)) : <p>저장된 속성이 없습니다.</p>}</details>
    </>}
    {node && <><h4>직접 연결 {links.length.toLocaleString()}개</h4>{links.slice(0,limit).map(l =>
      <button className="whole-related" key={l.id} onClick={()=>select({kind:'link',item:l})}>
        {relName(l)} {l.source===node.id ? '→' : '←'} {scene.byId.get(l.source===node.id ? l.target : l.source)!.name}
      </button>)}{links.length>limit && <button onClick={()=>setLimit(limit+20)}>연결 더 보기</button>}</>}
  </aside>;
}

function Explorer({ data, scene, dark, caseLimit }: {data:Overview; scene:Scene; dark:boolean; caseLimit:number}) {
  const layer = useMemo(()=>edgeLayer(scene,dark),[scene,dark]);
  const visible = useRef({left:0, right:0, top:0, bottom:0});
  const picker = useMemo(()=>document.createElement('canvas').getContext('2d')!,[]);
  const host = useRef<HTMLDivElement>(null);
  const fg = useRef<ForceGraphMethods<Dot> | undefined>(undefined);
  const [size, setSize] = useState({width:0,height:0});
  const [selection, select] = useState<Selection|null>(null);
  const [query,setQuery] = useState(''), [page,setPage] = useState(0), [retry,setRetry] = useState(0);
  const results = useRead<Hit[]>(query.trim() ? base+'/search' : null,{term:query.trim(),skip:page*30,...caseParams(caseLimit)},retry,200);
  const focusLines = useMemo(()=>selection?.kind === 'link' ? [selection.item] : scene.incident.get(selection?.item.id ?? '') ?? [],[selection,scene]);
  const neighbors = useMemo(()=>new Set(focusLines.flatMap(l=>[l.source,l.target])),[focusLines]);
  useEffect(()=>{
    const observer = new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));
    observer.observe(host.current!);
    return ()=>observer.disconnect();
  },[]);
  const fit = () => {
    fg.current?.centerAt(scene.width/2,scene.height/2);
    fg.current?.zoom(Math.max(.01, .94 * Math.min(size.width/scene.width,size.height/scene.height)));
  };
  useEffect(()=>{ if(size.width && size.height) {const frame=requestAnimationFrame(fit); return ()=>cancelAnimationFrame(frame);} },[size,scene]);
  function focus(node:Dot) {
    select({kind:'node',item:node}); setQuery('');
    fg.current?.centerAt(node.x,node.y,250); fg.current?.zoom(3,250);
  }
  function pickLine(event:MouseEvent) {
    const rect = host.current!.getBoundingClientRect(), graph = fg.current!;
    const {x,y} = graph.screen2GraphCoords(event.clientX-rect.left,event.clientY-rect.top);
    const tolerance = 3/graph.zoom();
    picker.lineWidth = 2*tolerance;
    const hit = (l:Line) => x >= l.minX-tolerance && x <= l.maxX+tolerance && y >= l.minY-tolerance && y <= l.maxY+tolerance && picker.isPointInStroke(l.path,x,y);
    const line = focusLines.find(hit) ?? scene.lines.find(hit);
    select(line ? {kind:'link',item:line} : null);
  }
  const ink = dark ? '#EFF5FA' : '#172A38';
  return <>
    <header className="whole-header"><div><span>사례 {data.nodes.filter(n=>n.group === 'case').length}건 · 항목 {data.nodes.length.toLocaleString()}개 · 연결 {data.links.length.toLocaleString()}개</span></div>
      <div className="whole-search"><input type="search" aria-label="전체 그래프 검색" placeholder="이름·사례번호·사고 개요 검색" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
        {query.trim() && <div className="whole-results">{results?.error ? <Retry onClick={()=>setRetry(retry+1)}/> : !results?.data ? '찾는 중…' :
          <>{!results.data.length && '검색 결과가 없습니다.'}{results.data.slice(0,30).map(hit=>{
            const n=scene.byId.get(hit.id); return n && <button key={n.id} onClick={()=>focus(n)}><small>{n.kind}</small> {n.name}{hit.excerpt && <span>{hit.excerpt}</span>}</button>;
          })}{page>0 && <button onClick={()=>setPage(page-1)}>이전 결과</button>}{results.data.length>30 && <button onClick={()=>setPage(page+1)}>다음 결과</button>}</>}</div>}
      </div>
    </header>
    <div className="whole-stage"><div className="whole-canvas" ref={host}>{size.width>0 && size.height>0 &&
      <ForceGraph2D<Dot> ref={fg} width={size.width} height={size.height} graphData={scene.graph} cooldownTicks={0}
        minZoom={.01} maxZoom={24} enableNodeDrag={false} nodeRelSize={4} nodeVal={n=>n.group==='case' ? 3 : 1} nodeLabel={()=>''}
        onNodeClick={node=>select({kind:'node',item:node as Dot})} onBackgroundClick={pickLine}
        onRenderFramePre={(ctx, scale)=>{
          const center = fg.current?.centerAt();
          if (center) visible.current = {
            left: center.x-size.width/(2*scale)-120, right: center.x+size.width/(2*scale)+8,
            top: center.y-size.height/(2*scale)-12, bottom: center.y+size.height/(2*scale)+12,
          };
          ctx.save(); ctx.globalAlpha=selection ? .32 : .8; ctx.drawImage(layer,0,0,scene.width,scene.height); ctx.restore();
          ctx.strokeStyle=dark?'#8bd9ff':'#117499'; ctx.lineWidth=1.7;
          for(const l of focusLines) ctx.stroke(l.path);
        }}
        nodeCanvasObject={(n,ctx,scale)=>{
          const bounds = visible.current;
          if (n.x < bounds.left || n.x > bounds.right || n.y < bounds.top || n.y > bounds.bottom) return;
          const selected = selection?.kind === 'node' && selection.item.id === n.id;
          ctx.fillStyle=selection && !selected && !neighbors.has(n.id) ? (dark?'#58646c':'#bdc7cb') : GROUP_COLOR[n.group];
          const radius = n.group === 'case' ? 7 : 4;
          ctx.beginPath();ctx.arc(n.x,n.y, selected ? radius+2 : radius,0,2*Math.PI);ctx.fill();
          if(selected || (scale>=2.2 && (!selection || neighbors.has(n.id)))) {
            ctx.font=`500 ${12/scale}px sans-serif`;ctx.fillStyle=ink;ctx.fillText(n.name.slice(0,26),n.x+radius+1,n.y);
          }
        }} />}</div>
      <div className="whole-tools"><button aria-label="확대" onClick={()=>fg.current?.zoom(Math.min(24,(fg.current?.zoom()??1)*1.6),180)}>＋</button><button aria-label="축소" onClick={()=>fg.current?.zoom(Math.max(.01,(fg.current?.zoom()??1)/1.6),180)}>−</button><button onClick={()=>{select(null);fit();}}>전체 보기</button></div>
      {selection && <Inspector caseLimit={caseLimit} key={selection.kind+selection.item.id} selection={selection} scene={scene} names={data.relations} select={select} close={()=>select(null)}/>}
    </div>
    <footer className="whole-footer"><span>큰 노란 점은 사고사례입니다. 기인물이나 유발요인을 누르면 이를 공유하는 사례가 강조됩니다.</span><details><summary>종류별 색상</summary><div>{scene.legend.map(n=><span key={n.kind}><i style={{background:GROUP_COLOR[n.group]}}/>{n.kind}</span>)}</div></details></footer>
  </>;
}

function CaseScene({data, dark, caseLimit}: {data:Overview; dark:boolean; caseLimit:number}) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const worker = new Worker(new URL('./casePositions.worker.ts', import.meta.url), { type:'module' });
    worker.onmessage = ({data: positions}: MessageEvent<Float32Array>) => {
      setScene(layout(data, positions));
      worker.terminate();
    };
    worker.onerror = () => { setFailed(true); worker.terminate(); };
    worker.postMessage(data);
    return () => worker.terminate();
  }, [data, attempt]);
  if (failed) return <Retry onClick={()=>{ setFailed(false); setAttempt(attempt + 1); }}/>;
  if (!scene) return <p role="status">사례와 연결된 항목을 배치하는 중…</p>;
  return <Explorer data={data} scene={scene} dark={dark} caseLimit={caseLimit}/>;
}

export default function WholeGraph({dark}:{dark:boolean}) {
  const [retry,setRetry]=useState(0);
  const [caseLimit,setCaseLimit] = useState(100);
  const result=useRead<Overview>(base,caseParams(caseLimit),retry);
  return <main className="whole-view">
    <header className="whole-header"><div><h2>전체 그래프</h2><span>제조업 제외 · 사례번호순</span></div>
      <label>표시할 사례 수 <select value={caseLimit} onChange={e=>setCaseLimit(Number(e.target.value))}>
        {[25,50,100,200].map(n=><option key={n} value={n}>{n}건</option>)}
        <option value={0}>전체 사례</option>
      </select></label>
    </header>
    {result?.error ? <Retry onClick={()=>setRetry(retry+1)}/> : !result?.data ? <p role="status">전체 그래프를 불러오는 중…</p>
    : !result.data.nodes.length ? <p>저장된 항목과 연결이 없습니다.</p> : <CaseScene key={caseLimit} data={result.data} dark={dark} caseLimit={caseLimit}/>}</main>;
}
