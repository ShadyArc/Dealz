// Pull the `window.initialData = {...}` JSON blob that ikman embeds in every page.

const MARKER = 'window.initialData =';

export function extractInitialData(html: string): any {
  const start = html.indexOf(MARKER);
  if (start === -1) throw new Error('initialData marker not found');
  const rest = html.slice(start + MARKER.length);
  const end = rest.indexOf('</script>');
  if (end === -1) throw new Error('initialData script not terminated');
  const js = rest.slice(0, end).trim().replace(/;\s*$/, '');
  return JSON.parse(js);
}
