// The Activity URL that opens one trace: /activity?trace=<id>, with the id escaped for the URL.
// Rows link here, and the Activity page reads the same parameter to pick the trace it shows.
export function traceHref(id: string): string {
  return `/activity?trace=${encodeURIComponent(id)}`;
}
