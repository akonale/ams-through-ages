import { findEdges } from './edges';

// Finding the lines takes a moment, so it happens beside the page, not in its way.
self.onmessage = ({ data }: MessageEvent<Parameters<typeof findEdges>>) => {
  const edges = findEdges(...data);
  self.postMessage(edges, { transfer: [edges.buffer] });
};
