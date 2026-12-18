import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import { InferenceSession, Tensor } from 'onnxruntime-node';

// E5 uses asymmetric prefixes, attention-masked mean pooling and L2 normalization.
export async function loadModel(dir: string) {
  const json = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const tokenizer = new Tokenizer(json('tokenizer.json'), json('tokenizer_config.json'));
  const session = await InferenceSession.create(join(dir, 'model_quantized.onnx'), {
    executionProviders: ['cpu'],
    intraOpNumThreads: 2,
    interOpNumThreads: 1,
  });
  return async (texts: string[], query: boolean) => {
    const rows = texts.map(
      (text) => tokenizer.encode((query ? 'query: ' : 'passage: ') + text).ids,
    );
    const windows = rows.flatMap((ids, i) => {
      const out = [];
      for (let offset = 1; offset < ids.length - 1; offset += 478) {
        out.push({ i, ids: [0, ...ids.slice(offset, Math.min(offset + 510, ids.length - 1)), 2] });
        if (offset + 510 >= ids.length - 1) break;
      }
      return out;
    });
    const vectors = rows.map(() => new Float32Array(384));
    for (let k = 0; k < windows.length; k += 8) {
      const batch = windows.slice(k, k + 8);
      const width = Math.max(...batch.map((x) => x.ids.length));
      const tensor = (fn: (ids: number[], j: number) => number) =>
        new Tensor(
          'int64',
          BigInt64Array.from(
            batch.flatMap((x) => Array.from({ length: width }, (_, j) => BigInt(fn(x.ids, j)))),
          ),
          [batch.length, width],
        );
      const result = await session.run({
        input_ids: tensor((ids, j) => ids[j] ?? 1),
        attention_mask: tensor((ids, j) => Number(j < ids.length)),
        token_type_ids: tensor(() => 0),
      });
      const data = result.last_hidden_state!.data as Float32Array;
      batch.forEach(({ i, ids }, row) => {
        const v = vectors[i]!;
        for (let j = 0; j < ids.length; j++)
          for (let d = 0; d < 384; d++) v[d] = v[d]! + data[(row * width + j) * 384 + d]!;
      });
    }
    return vectors.map((v) => {
      const norm = Math.hypot(...v);
      if (!norm) throw Error('Invalid E5 output');
      return Array.from(v, (n) => n / norm);
    });
  };
}
