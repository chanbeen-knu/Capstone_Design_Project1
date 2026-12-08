import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force-3d';
import type { Item, Overview } from './wholeGraphLayout';

const contextLinks = new Set(['LOADED_IN', 'OCCURRED_IN', 'IN_INDUSTRY']);
export function casePositions(data: Overview): Float32Array {
  const nodes = data.nodes.map(n => ({ id: n.id, x: NaN, y: NaN, isCase: n.group === 'case' }));
  const items = new Map(data.nodes.map(n => [n.id, n]));
  const degree = new Map<string, number>();
  for (const { source, target } of data.links) {
    degree.set(source, (degree.get(source) ?? 0) + 1);
    degree.set(target, (degree.get(target) ?? 0) + 1);
  }
  // A shared hazard should bring its cases together. A common ingestion record
  // or year should not pull every case into the same spot.
  const links = data.links.filter(l => l.source !== l.target).map(l => {
    const source = items.get(l.source)!, target = items.get(l.target)!;
    const caseEdge = source.group === 'case' || target.group === 'case';
    const hub = Math.max(degree.get(l.source)!, degree.get(l.target)!);
    const weight = contextLinks.has(l.type) ? .035 : caseEdge ? .95 : .18;
    return { source:l.source, target:l.target, strength:weight / Math.sqrt(hub), distance:caseEdge ? 34 : 62 };
  });
  const ticks = nodes.length > 2000 ? 90 : 180;
  const simulation = forceSimulation(nodes, 2).stop()
    .alphaDecay(1 - Math.pow(.003, 1 / ticks))
    .force('relations', forceLink(links).id((n:Item) => n.id)
      .distance((l:{distance:number}) => l.distance).strength((l:{strength:number}) => l.strength))
    .force('repulsion', forceManyBody().strength(-60).distanceMax(280))
    .force('spacing', forceCollide().radius((n:{isCase:boolean}) => n.isCase ? 13 : 8))
    .force('x', forceX().strength(.012)).force('y', forceY().strength(.012));
  simulation.tick(ticks);
  return Float32Array.from(nodes.flatMap(n => [n.x, n.y]));
}
