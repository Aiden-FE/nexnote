import { loadModel } from './model';
const port = process.parentPort;
let model: ReturnType<typeof loadModel> | undefined;
port.on('message', async ({ data }) => {
  try {
    const run = await (model ??= loadModel(data.dir));
    port.postMessage({ vectors: await run(data.texts, data.query) });
  } catch (error) {
    port.postMessage({ error: String(error) });
  }
});
