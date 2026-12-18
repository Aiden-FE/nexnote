import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const root = 'tmp/e5';
const revision = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const files = {
  'onnx/model_quantized.onnx': 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
  'tokenizer_config.json': 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  'tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
};
await mkdir(root, { recursive: true });
const digest = (data) => createHash('sha256').update(data).digest('hex');
for (const [name, hash] of Object.entries(files)) {
  const path = join(root, name.split('/').at(-1));
  if ((await readFile(path).then(digest, () => null)) === hash) continue;
  const response = await fetch(
    `https://huggingface.co/Xenova/multilingual-e5-small/resolve/${revision}/${name}`,
  );
  if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== hash) throw Error(`${name}: SHA256 mismatch`);
  await writeFile(path + '.part', bytes);
  await rename(path + '.part', path);
}
