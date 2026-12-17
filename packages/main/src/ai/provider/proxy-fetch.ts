type ProxyFetchLoader = (proxyUrl: string, bypass: string[]) => Promise<typeof fetch>;
type DirectFetchLoader = () => Promise<typeof fetch>;
export type ProxyUrlResolver = (targetUrl: string) => Promise<string | null>;

async function loadUndiciProxyFetch(proxyUrl: string, bypass: string[]): Promise<typeof fetch> {
  const { EnvHttpProxyAgent, fetch: undiciFetch } = await import('undici');
  const inheritedBypass = process.env.no_proxy ?? process.env.NO_PROXY ?? '';
  const noProxy = [...inheritedBypass.split(/[\s,]+/), ...bypass].filter(Boolean).join(',');
  const dispatcher = new EnvHttpProxyAgent({
    httpProxy: proxyUrl,
    httpsProxy: proxyUrl,
    noProxy,
  });
  return (input, init) =>
    undiciFetch(
      input as never,
      { ...(init ?? {}), dispatcher } as never,
    ) as unknown as Promise<Response>;
}

let sharedDirectFetch: Promise<typeof fetch> | null = null;

function loadUndiciDirectFetch(): Promise<typeof fetch> {
  if (!sharedDirectFetch) {
    sharedDirectFetch = import('undici')
      .then(({ Agent, fetch: undiciFetch }) => {
        const dispatcher = new Agent();
        return (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
          undiciFetch(
            input as never,
            { ...(init ?? {}), dispatcher } as never,
          ) as unknown as Promise<Response>;
      })
      .catch((error) => {
        sharedDirectFetch = null;
        throw error;
      });
  }
  return sharedDirectFetch;
}

export function createProxyFetch(
  proxyUrl: string,
  bypass: string[] = [],
  loadProxyFetch: ProxyFetchLoader = loadUndiciProxyFetch,
): typeof fetch {
  let proxyFetch: Promise<typeof fetch> | undefined;
  return (input, init) => {
    proxyFetch ??= loadProxyFetch(proxyUrl, bypass);
    return proxyFetch.then((fetchWithProxy) => fetchWithProxy(input, init));
  };
}

/** Resolve a proxy per request so PAC/system exceptions can differ by target host. */
export function createDynamicProxyFetch(
  proxyResolver: ProxyUrlResolver,
  bypass: string[] = [],
  directFetch?: typeof fetch,
  loadProxyFetch: ProxyFetchLoader = loadUndiciProxyFetch,
  loadDirectFetch: DirectFetchLoader = loadUndiciDirectFetch,
): typeof fetch {
  const proxyFetches = new Map<string, typeof fetch>();
  let directFetchPromise: Promise<typeof fetch> | null = null;
  const resolveDirectFetch = (): Promise<typeof fetch> => {
    if (directFetch) return Promise.resolve(directFetch);
    directFetchPromise ??= loadDirectFetch();
    return directFetchPromise;
  };
  return (input, init) => {
    const targetUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return proxyResolver(targetUrl).then(async (proxyUrl) => {
      if (!proxyUrl) return (await resolveDirectFetch())(input, init);
      let proxyFetch = proxyFetches.get(proxyUrl);
      if (!proxyFetch) {
        proxyFetch = createProxyFetch(proxyUrl, bypass, loadProxyFetch);
        proxyFetches.set(proxyUrl, proxyFetch);
      }
      return proxyFetch(input, init);
    });
  };
}
