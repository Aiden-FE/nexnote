// Different scripts have different cosine baselines on multilingual-e5-small.
// Keep the raw similarity for diagnostics. Calibrate relative rank separately.
export function relevance(query: string, text: string, similarity: number) {
  const mixed = /\p{Script=Han}/u.test(query) !== /\p{Script=Han}/u.test(text);
  return similarity + (mixed ? 0.05 : 0);
}
export const minimumRelevance = 0.835;
