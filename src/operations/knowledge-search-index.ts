export interface KnowledgeSearchTokenRow {
  token: string;
  title_hits: number;
  description_hits: number;
  content_hits: number;
  tag_hits: number;
}

const MAX_TOKEN_CODE_POINTS = 64;
export const MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT = 512;

const countTokens = (value: string): Map<string, number> => {
  const counts = new Map<string, number>();
  const normalized = value.normalize("NFKC").toLocaleLowerCase("und");
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if ([...token].length > MAX_TOKEN_CODE_POINTS) continue;
    counts.set(token, Math.min(1000, (counts.get(token) ?? 0) + 1));
  }
  return counts;
};

const parseTags = (tagsJson: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
};

/** Deterministic, bounded, portable tokenization. No database or network access. */
export function buildKnowledgeSearchTokenRows(input: {
  title: string;
  description: string;
  content: string;
  tagsJson: string;
}): KnowledgeSearchTokenRow[] {
  const title = countTokens(input.title);
  const description = countTokens(input.description);
  const content = countTokens(input.content);
  const tags = countTokens(parseTags(input.tagsJson).join(" "));
  const tokens = new Set([...title.keys(), ...description.keys(), ...content.keys(), ...tags.keys()]);
  return [...tokens].sort().slice(0, MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT).map((token) => ({
    token,
    title_hits: title.get(token) ?? 0,
    description_hits: description.get(token) ?? 0,
    content_hits: content.get(token) ?? 0,
    tag_hits: tags.get(token) ?? 0
  }));
}
