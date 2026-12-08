import { casePositions } from './casePositions';
import type { Overview } from './wholeGraphLayout';

self.onmessage = ({ data }: MessageEvent<Overview>) => {
  const positions = casePositions(data);
  self.postMessage(positions, { transfer: [positions.buffer] });
};
