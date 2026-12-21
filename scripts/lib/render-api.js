// Cliente mínimo da API do Render (https://api-docs.render.com), para o backup e
// a renovação do banco (issue #37).
const FAILED = ['build_failed', 'update_failed', 'canceled', 'pre_deploy_failed', 'deactivated'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function renderApi({ key, base = 'https://api.render.com/v1', pollMs = 10_000, timeoutMs = 15 * 60_000 }) {
  if (!key) throw new Error('RENDER_API_KEY não definida');

  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    }).catch((err) => {
      throw new Error(`API do Render: ${method} ${path} não respondeu (${err.cause?.code ?? err.message})`);
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`API do Render: ${method} ${path} respondeu ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  async function poll(what, check) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) throw new Error(`Tempo esgotado esperando ${what}`);
      await sleep(pollMs);
    }
  }

  /** O filtro da API pode trazer parecidos: exige o nome exato, e um só. */
  async function findOne(kind, name) {
    const rows = await call('GET', `/${kind === 'postgres' ? 'postgres' : 'services'}?name=${encodeURIComponent(name)}&limit=100`);
    const found = rows.map((r) => r[kind]).filter((r) => r.name === name);
    if (found.length > 1) throw new Error(`Há ${found.length} recursos chamados ${name} no Render: renomeie ou apague o que sobra`);
    return found[0] ?? null;
  }

  return {
    findDatabase: (name) => findOne('postgres', name),
    async findService(name) {
      const service = await findOne('service', name);
      if (!service) throw new Error(`Serviço ${name} não encontrado no Render`);
      return service;
    },
    database: (id) => call('GET', `/postgres/${id}`),
    connection: (id) => call('GET', `/postgres/${id}/connection-info`),
    createDatabase: (data) => call('POST', '/postgres', data),
    deleteDatabase: (id) => call('DELETE', `/postgres/${id}`),
    waitDatabase: (id) => poll('o banco ficar disponível', async () => ((await call('GET', `/postgres/${id}`)).status === 'available')),
    setEnv: (serviceId, name, value) => call('PUT', `/services/${serviceId}/env-vars/${name}`, { value }),
    /** Reinicia com as variáveis novas, sem refazer o build, e espera entrar no ar. */
    async deploy(serviceId) {
      let deploy = await call('POST', `/services/${serviceId}/deploys`, { deployMode: 'deploy_only' });
      if (!deploy?.id) deploy = (await call('GET', `/services/${serviceId}/deploys?limit=1`))[0].deploy; // 202: entrou na fila
      await poll('o deploy entrar no ar', async () => {
        const { status } = await call('GET', `/services/${serviceId}/deploys/${deploy.id}`);
        if (FAILED.includes(status)) throw new Error(`O deploy terminou como ${status}`);
        return status === 'live';
      });
    },
  };
}
