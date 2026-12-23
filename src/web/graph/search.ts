import type { WebNode } from './web-graph.types';

function fold(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е');
}

/** Поиск по подписи, `id` и описанию; все слова запроса обязаны найтись, окончание слова не важно. */
export function search(
  nodes: readonly WebNode[],
  query: string,
  extra?: (node: WebNode) => string,
): WebNode[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored = nodes.flatMap((node) => {
    const label = fold(node.label);
    const id = fold(node.id);
    const tail = id.slice(id.lastIndexOf('/') + 1);
    const rest = fold(`${extra?.(node) ?? ''}`);
    const about = fold(node.description);
    let score = 0;
    for (const word of words) {
      const stem =
        word.length > 4 ? word.slice(0, Math.max(4, word.length - 2)) : word;
      const s =
        label === word || tail === word
          ? 100
          : label.startsWith(word) || tail.startsWith(word)
            ? 60
            : label.includes(word) || tail.includes(word)
              ? 40
              : label.includes(stem)
                ? 36
                : rest.includes(word)
                  ? 34
                  : rest.includes(stem)
                    ? 26
                    : id.includes(word)
                      ? 15
                      : about.includes(stem)
                        ? 6
                        : 0;
      if (s === 0) return [];
      score += s;
    }
    return [{ node, score }];
  });
  return scored
    .sort((a, b) => b.score - a.score || a.node.id.length - b.node.id.length)
    .map((s) => s.node);
}
