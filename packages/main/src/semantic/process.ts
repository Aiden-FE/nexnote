import { app, utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';

export class LocalInference {
  private child?: UtilityProcess;
  private idle?: NodeJS.Timeout;
  private queue: Array<{
    texts: string[];
    query: boolean;
    resolve: (v: number[][]) => void;
    reject: (e: Error) => void;
  }> = [];
  private busy = false;
  private stopped = false;
  embed(texts: string[], query: boolean) {
    return new Promise<number[][]>((resolve, reject) => {
      this.queue[query ? 'unshift' : 'push']({ texts, query, resolve, reject });
      this.next();
    });
  }
  private next() {
    if (this.busy || this.stopped) return;
    clearTimeout(this.idle);
    const task = this.queue.shift();
    if (!task) {
      this.idle = setTimeout(() => this.close(), 120000);
      return;
    }
    this.busy = true;
    const attempt = async () => {
      if (this.stopped) throw Error('Stopped');
      const child = (this.child ??= utilityProcess.fork(join(__dirname, 'semantic-worker.js'), [], {
        serviceName: 'NexNote Embedding',
      }));
      return new Promise<number[][]>((resolve, reject) => {
        const finish = (error?: Error, vectors?: number[][]) => {
          clearTimeout(timeout);
          child.off('message', receive);
          child.off('exit', exit);
          if (error) {
            this.close();
            reject(error);
          } else resolve(vectors!);
        };
        const exit = () => finish(Error('Inference process exited'));
        const timeout = setTimeout(() => finish(Error('Inference timed out')), 60000);
        const receive = (data: { error?: string; vectors?: number[][] }) =>
          finish(data.error ? Error(data.error) : undefined, data.vectors);
        child.once('message', receive);
        child.once('exit', exit);
        child.postMessage({
          dir: app.isPackaged
            ? join(process.resourcesPath, 'e5')
            : join(app.getAppPath(), 'tmp/e5'),
          texts: task.texts,
          query: task.query,
        });
      });
    };
    void attempt()
      .catch(() => attempt())
      .then(task.resolve, task.reject)
      .finally(() => {
        this.busy = false;
        this.next();
      });
  }
  shutdown() {
    this.stopped = true;
    for (const task of this.queue.splice(0)) task.reject(Error('Stopped'));
    this.close();
  }
  close() {
    clearTimeout(this.idle);
    this.child?.kill();
    this.child = undefined;
  }
}
