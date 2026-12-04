const numberFormat = new Intl.NumberFormat('ko-KR');

export default function YearTrend({ rows }) {
  const years = rows.flatMap(({ label, count }) => {
    const year = /^(\d{4})(?:\s*년)?$/.exec(String(label).trim());
    return year && Number.isFinite(count) && count >= 0 ? [{ year: Number(year[1]), count }] : [];
  }).sort((a, b) => a.year - b.year);
  if (!years.length) return null;

  const firstYear = years[0].year;
  const yearSpan = years.at(-1).year - firstYear;
  const peak = Math.max(...years.map(({ count }) => count));
  const tickStep = Math.max(1, Math.ceil(peak / 4));
  const ceiling = tickStep * 4;
  const plotWidth = Math.max(156, Math.min(yearSpan, 24) * 52);
  const left = Math.max(40, numberFormat.format(ceiling).length * 6 + 10);
  const right = Math.max(24, numberFormat.format(peak).length * 3 + 6);
  const width = left + plotWidth + right;
  const top = 22;
  const bottom = 142;
  const yAt = count => bottom - count / ceiling * (bottom - top);
  const points = years.map(({ year, count }) => ({
    year, count,
    x: left + (yearSpan ? (year - firstYear) / yearSpan : .5) * plotWidth,
    y: yAt(count),
  }));

  return <figure className="answer-year-chart" style={{ '--year-chart-width': `${width}px` }}>
    <svg viewBox={`0 0 ${width} 166`} role="img" aria-label="연도별 사례 수">
      {[0, 1, 2, 3, 4].map(tick => {
        const count = tick * tickStep;
        const y = yAt(count);
        return <g key={tick}>
          <line className="answer-year-gridline" x1={left} x2={left + plotWidth} y1={y} y2={y}/>
          <text className="answer-year-axis-label" x={left - 8} y={y} textAnchor="end" dominantBaseline="central">
            {numberFormat.format(count)}
          </text>
        </g>;
      })}
      {points.length > 1 && <polyline className="answer-year-line" points={points.map(({ x, y }) => `${x},${y}`).join(' ')}/>}
      {points.map(({ year, count, x, y }) => <g key={year}>
        <circle className="answer-year-dot" cx={x} cy={y} r={3.25}>
          <title>{`${year}년 ${numberFormat.format(count)}건`}</title>
        </circle>
        <text className="answer-year-count" x={x} y={y - 8} textAnchor="middle">{numberFormat.format(count)}</text>
        <text className="answer-year-axis-label" x={x} y={bottom + 16} textAnchor="middle">{year}</text>
      </g>)}
    </svg>
  </figure>;
}
