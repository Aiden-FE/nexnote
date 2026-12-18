import { LocalInference } from './process';
import { SemanticStore, chunks } from './store';
export async function verifySemantic() {
  const inference = new LocalInference();
  const store = new SemanticStore(':memory:');
  try {
    const blocks = chunks(
      ['Reimbursement for business travel and expenses', 'Gardening and flowers'].map(
        (content, i) => ({
          content,
          path: i + '.md',
          pageId: i,
          title: '',
          position: 0,
          blockId: null,
          blockType: 'paragraph',
          blockRowid: i,
        }),
      ),
      new Map(),
      'smoke',
    );
    const vectors = await inference.embed(
      blocks.map((b) => b.text),
      false,
    );
    store.put(blocks, vectors);
    const [q] = await inference.embed(['travel expense claims'], true);
    if (q?.length !== 384 || (await store.nearest(q, 1))[0]?.hash !== blocks[0]!.hash)
      throw Error('Semantic retrieval failed');
  } finally {
    store.close();
    inference.shutdown();
  }
}
