import { findEdges } from './edges';

export interface EdgesRequest {
  key: string;
  input: Parameters<typeof findEdges>;
}

export interface EdgesReply {
  key: string;
  edges: Uint32Array<ArrayBuffer>;
}

// Finding the lines takes a moment, so it happens beside the page, not in its way.
self.onmessage = ({ data: { key, input } }: MessageEvent<EdgesRequest>) => {
  const edges = findEdges(...input);
  self.postMessage({ key, edges } satisfies EdgesReply, { transfer: [edges.buffer] });
};
