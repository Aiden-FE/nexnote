// Disposable Smart HTTP remote for the packaged-app exercises. Only the
// synthetic bare repo is served. Outages do not affect the host network.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';

export async function createTestRemote(home, env) {
  const prefix = '/' + randomUUID();
  let offline = false;
  let rejected = 0;
  const server = createServer(async (req, res) => {
    try {
      const [path, query = ''] = req.url.split('?');
      const route = path.slice(prefix.length);
      if (
        !path.startsWith(prefix + '/') ||
        !(
          (req.method === 'GET' &&
            route === '/info/refs' &&
            /^service=git-(upload|receive)-pack$/.test(query)) ||
          (req.method === 'POST' && /^\/git-(upload|receive)-pack$/.test(route) && !query)
        )
      ) {
        res.writeHead(404).end();
        return;
      }
      if (offline) {
        rejected++;
        res.writeHead(503).end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4194304) throw Error('excessive request');
        chunks.push(chunk);
      }
      const output = execFileSync('git', ['http-backend'], {
        cwd: home,
        windowsHide: true,
        input: Buffer.concat(chunks),
        timeout: 20000,
        maxBuffer: 8388608,
        env: {
          ...env,
          GIT_PROJECT_ROOT: home,
          GIT_HTTP_EXPORT_ALL: '1',
          PATH_INFO: '/remote.git' + route,
          QUERY_STRING: query,
          REQUEST_METHOD: req.method,
          CONTENT_TYPE: req.headers['content-type'] ?? '',
          CONTENT_LENGTH: String(size),
          HTTP_GIT_PROTOCOL: req.headers['git-protocol'] ?? '',
          REMOTE_USER: 'qa',
          REMOTE_ADDR: '127.0.0.1',
        },
      });
      const split = output.indexOf('\r\n\r\n');
      if (split === -1) throw Error('invalid Git response');
      for (const line of output.subarray(0, split).toString().split('\r\n')) {
        const colon = line.indexOf(':');
        const key = line.slice(0, colon),
          value = line.slice(colon + 1).trim();
        if (key.toLowerCase() === 'status') res.statusCode = parseInt(value, 10);
        else res.setHeader(key, value);
      }
      res.end(output.subarray(split + 4));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    setOffline(value) {
      offline = value;
    },
    rejected() {
      return rejected;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
