import type { Group } from './api';

export interface Item { id: string; name: string; kind: string; group: Group }
export interface Connection { id: string; source: string; target: string; type: string }
export interface Overview { nodes: Item[]; links: Connection[]; relations: Record<string, string> }
export interface Dot extends Item { x: number; y: number; fx: number; fy: number }
export interface Line extends Connection {
  path: Path2D; minX: number; maxX: number; minY: number; maxY: number;
}

export function layout(data: Overview, positions: Float32Array) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < positions.length; i += 2) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]);
    maxY = Math.max(maxY, positions[i + 1]);
  }
  const margin = 24;
  const width = Math.max(0, maxX - minX) + 2 * margin;
  const height = Math.max(0, maxY - minY) + 2 * margin;
  const legend = new Map<string, Item>();
  const nodes: Dot[] = data.nodes.map((item, i) => {
    const x = positions[i * 2] - minX + margin, y = positions[i * 2 + 1] - minY + margin;
    legend.set(item.kind, item);
    return { ...item, x, y, fx: x, fy: y };
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  const incident = new Map<string, Line[]>();
  const seen = new Map<string, number>();
  const lines = data.links.map(link => {
    const a = byId.get(link.source)!, b = byId.get(link.target)!;
    const forward = a.id <= b.id;
    const pair = forward ? [a.id, b.id] : [b.id, a.id];
    const key = JSON.stringify(pair), index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    const path = new Path2D();
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
    const offset = Math.ceil(index / 2) * (index % 2 ? 1 : -1) * (forward ? 1 : -1) * 20;
    const cx = (a.x + b.x) / 2 - dy / length * offset, cy = (a.y + b.y) / 2 + dx / length * offset;
    const loop = a === b ? 8 + index * 6 : 0;
    if (loop) path.arc(a.x, a.y - loop, loop, 0, Math.PI * 2);
    else {
      path.moveTo(a.x, a.y);
      if (index) path.quadraticCurveTo(cx, cy, b.x, b.y);
      else path.lineTo(b.x, b.y);
    }
    const line = { ...link, path, minX: Math.min(a.x-loop,b.x,cx), maxX: Math.max(a.x+loop,b.x,cx),
      minY: Math.min(a.y-2*loop,b.y,cy), maxY: Math.max(a.y,b.y,cy) };
    for (const id of new Set(pair)) {
      if (!incident.has(id)) incident.set(id, []);
      incident.get(id)!.push(line);
    }
    return line;
  });
  return { graph: { nodes, links: [] }, lines, byId, incident, width, height,
    legend: [...legend.values()] };
}

export type Scene = ReturnType<typeof layout>;

// Rasterize the static network once so pan and zoom do not repaint 80,000 paths per frame.
export function edgeLayer(scene: Scene, dark: boolean) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, 3072 / Math.max(scene.width, scene.height, 1));
  canvas.width = Math.ceil(scene.width * scale);
  canvas.height = Math.ceil(scene.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  const sparse = scene.lines.length < 4000;
  ctx.strokeStyle = dark ? (sparse ? '#889eada0' : '#b1c8df21') : (sparse ? '#60788c88' : '#425c721f');
  ctx.lineWidth = .65;
  // Batch short runs to retain density while reducing canvas state changes.
  for (let i = 0; i < scene.lines.length; i += 100) {
    const batch = new Path2D();
    for (const line of scene.lines.slice(i, i + 100)) batch.addPath(line.path);
    ctx.stroke(batch);
  }
  return canvas;
}
