/**
 * Normalise formatting whitespace in a source fragment so source-contract
 * assertions do not depend on where the Vue template formatter breaks lines.
 * Collapses every whitespace run to one space, then drops the whitespace that
 * formatting adds around markup tags and before `>` / `/>`. Tokens, attributes,
 * props/events, order and text stay intact.
 */
export function squash(source: string): string {
  return source
    .replace(/\s+/g, ' ')
    .replace(/\s+>/g, '>')
    .replace(/\s+\/>/g, '/>')
    .replace(/>\s+/g, '>')
    .replace(/\s+</g, '<')
    .trim()
}
