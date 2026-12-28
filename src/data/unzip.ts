/** Loads a file that is gzip-compressed inside, whatever the web host does. */
export async function fetchUnzipped(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`Could not load ${url} (${response.status})`);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
