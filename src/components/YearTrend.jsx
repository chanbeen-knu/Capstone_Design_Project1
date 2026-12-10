const countText = value => value.toLocaleString('ko-KR');
const chartHeight = 149;
const plotTop = 25;
const plotBottom = chartHeight - 51;
const plotLeft = 54;

export default function YearTrend({ rows, total, groupedTotal }) {
  const counts = new Map();
  for (const row of rows) {
    const year = /^\s*(20\d{2})\s*년?\s*$/.exec(row.label)?.[1];
    if (year && Number.isFinite(row.count) && row.count >= 0) counts.set(Number(year), row.count);
  }
  if (!counts.size) return null;

  const recordedYears = [...counts.keys()];
  const firstYear = Math.min(...recordedYears);
  const lastYear = Math.max(...recordedYears);
  const listedTotal = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const complete = listedTotal === (groupedTotal ?? total);
  const yearCount = lastYear - firstYear + 1;
  const width = Math.max(300, yearCount * 49 + 76);
  const plotRight = width - 28;
  const maxCount = Math.max(1, ...counts.values());
  const tickBase = 10 ** Math.floor(Math.log10(Math.max(1, maxCount / 4)));
  const tickStep = [1, 2, 5, 10].find(step => step * tickBase >= maxCount / 4) * tickBase;
  const tickCount = Math.ceil(maxCount / tickStep);
  const y = count => plotBottom - (count / (tickCount * tickStep)) * (plotBottom - plotTop);
  const points = Array.from({ length: yearCount }, (_, index) => {
    const year = firstYear + index;
    const x = yearCount === 1 ? (plotLeft + plotRight) / 2 : plotLeft + index * (plotRight - plotLeft) / (yearCount - 1);
    return { year, count: counts.get(year) ?? (complete ? 0 : null), x };
  });
  const path = points.map(({ count, x }, index) => {
    if (count === null) return '';
    const command = index === 0 || points[index - 1].count === null ? 'M' : 'L';
    return `${command} ${x} ${y(count)}`;
  }).join(' ');

  return <figure>
    <div className="answer-year-chart" style={{ '--year-chart-width': `${width}px` }}>
      <svg viewBox={`0 0 ${width} ${chartHeight}`} role="img" aria-label="연도별 사고 사례 수 꺾은선 그래프">
        <desc>{points.filter(({ count }) => count !== null).map(({ year, count }) => `${year}년 ${countText(count)}건`).join(', ')}</desc>
        <text className="answer-year-axis-label" x={plotLeft - 8} y={plotTop - 14} textAnchor="end">(건수)</text>
        {Array.from({ length: tickCount + 1 }, (_, index) => {
          const count = index * tickStep;
          return <g key={count}>
            <line className="answer-year-gridline" x1={plotLeft} x2={plotRight} y1={y(count)} y2={y(count)}/>
            <text className="answer-year-axis-label" x={plotLeft - 8} y={y(count)} textAnchor="end" dominantBaseline="middle">{countText(count)}</text>
          </g>;
        })}
        <path className="answer-year-line" d={path}/>
        {points.map(({ year, count, x }) => <g key={year}>
          <text className="answer-year-axis-label" x={x} y={plotBottom + 21} textAnchor="middle">{year}년</text>
          {count !== null && <>
            <circle className="answer-year-dot" cx={x} cy={y(count)} r="3.5"/>
            <text className="answer-year-count" x={x} y={y(count) - 9} textAnchor="middle">{countText(count)}건</text>
          </>}
        </g>)}
        <text className="answer-year-axis-label" x={(plotLeft + plotRight) / 2} y={plotBottom + 39} textAnchor="middle">(년도)</text>
      </svg>
    </div>
    {Number.isFinite(groupedTotal) && listedTotal < groupedTotal && <figcaption>이 답변에 저장된 연도만 표시했어요.</figcaption>}
  </figure>;
}
