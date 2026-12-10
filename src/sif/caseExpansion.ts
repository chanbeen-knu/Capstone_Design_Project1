import type { GraphData, SifLink, SifNode } from './api';

export interface CaseExpansion {
  anchor: string;
  graph: GraphData;
  pathNodes: Set<string>;
  pathLinks: Set<string>;
}

export function ontologyId(node: SifNode) {
  return node.ontologyId ?? node.id;
}

export const caseLinkKey = (source: string, type: string, target: string) => JSON.stringify([source, type, target]);

// Walk actual relationships backwards from the selected attribute.
function pathsTo(anchor: string, links: SifLink[]) {
  const incoming = new Map<string, SifLink[]>();
  for (const link of links) {
    if (link.type === 'SAME_ATTRIBUTE') continue;
    const target = String(link.target);
    const edges = incoming.get(target) ?? [];
    edges.push(link);
    incoming.set(target, edges);
  }
  const next = new Map<string, SifLink>();
  const queue = new Set([anchor]);
  for (const id of queue) {
    for (const link of incoming.get(id) ?? []) {
      const source = String(link.source);
      if (queue.has(source)) continue;
      next.set(source, link);
      queue.add(source);
    }
  }
  return next;
}

export function attachCase(base: GraphData, added: GraphData, anchor: SifNode) {
  const root = added.nodes.find(node => node.root)!;
  const anchorId = ontologyId(anchor);
  const displayIds = new Map([[anchorId, anchor.id]]);
  const existing = new Map(base.nodes.filter(node => !node.root).map(node => [ontologyId(node), node.id]));
  const comparisons: GraphData['links'] = [];
  const nodes = added.nodes.filter(node => node.id !== anchorId).map(node => {
    const id = node.root ? node.id : JSON.stringify([root.id, node.id]);
    displayIds.set(node.id, id);
    const counterpart = existing.get(node.id);
    if (counterpart) comparisons.push({ source: counterpart, target: id, type: 'SAME_ATTRIBUTE', name: '' });
    return { ...node, id, ontologyId: node.id, caseCode: root.code || root.name };
  });
  const links = added.links.map(link => ({
    ...link,
    source: displayIds.get(String(link.source))!,
    target: displayIds.get(String(link.target))!,
  }));
  const previousPaths = pathsTo(anchor.id, base.links);
  const previousRoot = base.nodes.findLast(node => node.root && previousPaths.has(node.id));
  const pathNodes = new Set([anchor.id, root.id]);
  const pathLinks = new Set<string>();
  function includePath(start: string, next: Map<string, SifLink>) {
    let id = start;
    for (let link = next.get(id); link; link = next.get(id)) {
      const target = String(link.target);
      pathNodes.add(id);
      pathNodes.add(target);
      pathLinks.add(caseLinkKey(id, link.type, target));
      id = target;
    }
  }
  if (previousRoot) includePath(previousRoot.id, previousPaths);
  includePath(root.id, pathsTo(anchor.id, links));
  return {
    data: { nodes: [...base.nodes, ...nodes], links: [...base.links, ...links, ...comparisons] },
    expansion: { anchor: anchor.id, graph: { nodes, links }, pathNodes, pathLinks },
  };
}

type Point = { x: number; y: number };

export function expansionPositions(expansion: CaseExpansion, previous: (SifNode & Partial<Point>)[]) {
  const positions = new Map<string, Point>();
  for (const { id, x, y } of previous) {
    if (Number.isFinite(x) && Number.isFinite(y)) positions.set(id, { x: x!, y: y! });
  }
  const anchor = positions.get(expansion.anchor) ?? { x: 0, y: 0 };
  const root = expansion.graph.nodes.find(node => node.root)!;
  const occupied = [...positions.values()];
  const directions = Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8;
    const x = anchor.x + Math.cos(angle) * 230, y = anchor.y + Math.sin(angle) * 230;
    const overlap = occupied.reduce((sum, p) => sum + Math.max(0, 250 - Math.hypot(p.x - x, p.y - y)), 0);
    return { x, y, angle, overlap };
  });
  const center = directions.reduce((best, point) => point.overlap < best.overlap ? point : best);
  positions.set(root.id, center);
  occupied.push(center);
  const outgoing = new Map<string, string[]>();
  for (const { source, target } of expansion.graph.links) {
    const children = outgoing.get(String(source)) ?? [];
    children.push(String(target));
    outgoing.set(String(source), children);
  }
  const depths = new Map([[root.id, 0]]);
  const queue = [root.id];
  for (const id of queue) {
    for (const target of outgoing.get(id) ?? []) {
      if (depths.has(target)) continue;
      depths.set(target, depths.get(id)! + 1);
      queue.push(target);
    }
  }
  const rings = new Map<number, SifNode[]>();
  for (const node of expansion.graph.nodes) {
    if (positions.has(node.id)) continue;
    const depth = depths.get(node.id) ?? 1;
    const ring = rings.get(depth) ?? [];
    ring.push(node);
    rings.set(depth, ring);
  }
  for (const [depth, ring] of rings) {
    ring.forEach((node, index) => {
      const angle = center.angle + (index - (ring.length - 1) / 2) * (Math.PI * 1.55 / Math.max(1, ring.length - 1));
      let radius = depth * 100;
      let point = { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
      while (occupied.some(p => Math.hypot(p.x - point.x, p.y - point.y) < 30)) {
        radius += 32;
        point = { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
      }
      positions.set(node.id, point);
      occupied.push(point);
    });
  }
  return positions;
}
