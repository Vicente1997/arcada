// Arcada — ligação ao OneDrive (Microsoft Graph).
// Login: OAuth 2.0 com PKCE, sem servidor. Permissão pedida: só a pasta da app (Apps/Arcada).

const Nuvem = (() => {
  const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
  const SCOPE = 'Files.ReadWrite.AppFolder offline_access';
  const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
  const GRAPH_TESTE = LOCAL ? lerLS('arcada.teste.graph') : null;   // servidor simulado, só em testes locais
  const GRAPH = GRAPH_TESTE || 'https://graph.microsoft.com/v1.0';
  const REDIRECT = location.origin + location.pathname.replace(/[^/]*$/, '');
  const PEDACO = 320 * 1024 * 16;      // 5 MiB (múltiplo de 320 KiB, exigido pelo OneDrive)
  const LIMITE_SIMPLES = 4 * 1024 * 1024;

  function lerLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function gravarLS(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }

  // ---------- Autenticação ----------
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const aleatorio = (n = 32) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); };
  const tokens = () => { try { return JSON.parse(lerLS('arcada.tokens') || 'null'); } catch (e) { return null; } };

  const configurado = () => !!(ONEDRIVE_CLIENT_ID || GRAPH_TESTE);
  const ligado = () => !!tokens();

  async function entrar() {
    if (!ONEDRIVE_CLIENT_ID) throw new Error('Falta o ONEDRIVE_CLIENT_ID em config.js');
    const verifier = aleatorio(48), state = aleatorio(16);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    gravarLS('arcada.pkce', JSON.stringify({ verifier, state }));
    const p = new URLSearchParams({
      client_id: ONEDRIVE_CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPE,
      code_challenge: challenge, code_challenge_method: 'S256', state, response_mode: 'query',
    });
    location.assign(AUTH + '/authorize?' + p);
  }

  function sair() {
    gravarLS('arcada.tokens', null);
    gravarLS('arcada.pastasOK', null);
  }

  async function pedirToken(params) {
    const r = await fetch(AUTH + '/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ONEDRIVE_CLIENT_ID, scope: SCOPE, ...params }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error_description || d.error || 'Falha no login'); e.codigo = d.error; throw e; }
    gravarLS('arcada.tokens', JSON.stringify({
      access: d.access_token, refresh: d.refresh_token || tokens()?.refresh, expira: Date.now() + (d.expires_in - 120) * 1000,
    }));
  }

  // Chamar ao abrir a app: trata o regresso do login da Microsoft (?code=...).
  async function tratarRetorno() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    history.replaceState(null, '', REDIRECT);
    if (q.get('error')) throw new Error(q.get('error_description') || q.get('error'));
    const pk = JSON.parse(lerLS('arcada.pkce') || 'null');
    gravarLS('arcada.pkce', null);
    if (!pk || pk.state !== q.get('state')) throw new Error('O login não foi reconhecido. Tenta outra vez.');
    await pedirToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: pk.verifier });
    return true;
  }

  async function token(forcar) {
    const t = tokens();
    if (!t) throw erroSessao();
    if (GRAPH_TESTE) return t.access;
    if (!forcar && t.expira > Date.now()) return t.access;
    if (!t.refresh) throw erroSessao();
    try {
      await pedirToken({ grant_type: 'refresh_token', refresh_token: t.refresh });
    } catch (e) {
      if (e.codigo === 'invalid_grant') { sair(); throw erroSessao(); }
      throw e;
    }
    return tokens().access;
  }
  function erroSessao() { const e = new Error('Sessão do OneDrive expirada'); e.sessao = true; return e; }

  // ---------- Pedidos ao Graph ----------
  async function g(caminho, opts = {}, tentativa = 0) {
    const r = await fetch(caminho.startsWith('http') ? caminho : GRAPH + caminho, {
      ...opts, headers: { Authorization: 'Bearer ' + await token(tentativa === 1), ...(opts.headers || {}) },
    });
    if (r.status === 401 && tentativa === 0) return g(caminho, opts, 1);
    if ((r.status === 429 || r.status === 503) && tentativa < 3) {
      await new Promise(ok => setTimeout(ok, (+r.headers.get('Retry-After') || 2) * 1000));
      return g(caminho, opts, tentativa + 1);
    }
    return r;
  }
  async function gJSON(caminho, opts) {
    const r = await g(caminho, opts);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`OneDrive respondeu ${r.status}`);
    return r.status === 204 ? {} : r.json();
  }

  // Caminho dentro da pasta da app: "snes/Jogo.sfc" -> /me/drive/special/approot:/snes/Jogo.sfc:
  const raiz = p => '/me/drive/special/approot' + (p ? ':/' + p.split('/').map(encodeURIComponent).join('/') + ':' : '');

  async function prepararPastas(nomes) {
    if (lerLS('arcada.pastasOK') === nomes.join(',')) return;
    await gJSON(raiz());
    await Promise.all(nomes.map(async nome => {
      const r = await g(raiz() + '/children', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nome, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
      });
      if (!r.ok && r.status !== 409) throw new Error(`Não consegui criar a pasta ${nome} (${r.status})`);
    }));
    gravarLS('arcada.pastasOK', nomes.join(','));
  }

  async function listar(pasta) {
    let url = raiz(pasta) + '/children?$top=999';
    const itens = [];
    while (url) {
      const d = await gJSON(url);
      if (!d) break;
      itens.push(...(d.value || []));
      url = d['@odata.nextLink'] || null;
    }
    return itens;
  }

  const item = caminho => gJSON(raiz(caminho));
  const itemPorId = id => gJSON('/me/drive/items/' + encodeURIComponent(id));
  const pastaRaiz = () => gJSON(raiz());

  // Descarrega um item (objeto do Graph) com progresso. Devolve Blob.
  async function descarregarItem(it, progresso) {
    let url = it['@microsoft.graph.downloadUrl'];
    if (!url) url = (await itemPorId(it.id))['@microsoft.graph.downloadUrl'];
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Falha ao descarregar (${r.status})`);
    const total = +r.headers.get('Content-Length') || it.size || 0;
    if (!r.body || !progresso) return r.blob();
    const leitor = r.body.getReader();
    const partes = []; let recebido = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      partes.push(value); recebido += value.length;
      progresso(recebido, total);
    }
    return new Blob(partes);
  }

  async function descarregar(caminho, progresso) {
    const it = await item(caminho);
    return it ? descarregarItem(it, progresso) : null;
  }

  async function enviar(caminho, blob, progresso) {
    if (blob.size <= LIMITE_SIMPLES) {
      const r = await g(raiz(caminho) + '/content', { method: 'PUT', body: blob });
      if (!r.ok) throw new Error(`Falha ao enviar (${r.status})`);
      progresso?.(blob.size, blob.size);
      return r.json();
    }
    const s = await gJSON(raiz(caminho) + '/createUploadSession', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
    });
    if (!s?.uploadUrl) throw new Error('O OneDrive não aceitou o envio');
    for (let ini = 0; ini < blob.size; ini += PEDACO) {
      const fim = Math.min(ini + PEDACO, blob.size);
      const r = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${ini}-${fim - 1}/${blob.size}` }, body: blob.slice(ini, fim) });
      if (!r.ok) throw new Error(`Falha ao enviar (${r.status})`);
      progresso?.(fim, blob.size);
      if (fim === blob.size) return r.json();
    }
  }

  async function apagar(id) {
    const r = await g('/me/drive/items/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(`Não consegui apagar (${r.status})`);
  }

  async function mover(id, pastaDestino, novoNome) {
    const destino = await item(pastaDestino);
    if (!destino) throw new Error('Pasta de destino não existe');
    return gJSON('/me/drive/items/' + encodeURIComponent(id), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentReference: { id: destino.id }, ...(novoNome ? { name: novoNome } : {}), '@microsoft.graph.conflictBehavior': 'rename' }),
    });
  }

  async function lerJSON(caminho) {
    const b = await descarregar(caminho);
    if (!b) return null;
    try { return JSON.parse(await b.text()); } catch (e) { return null; }
  }
  const escreverJSON = (caminho, obj) => enviar(caminho, new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));

  return { configurado, ligado, entrar, sair, tratarRetorno, prepararPastas, listar, item, itemPorId, pastaRaiz,
    descarregar, descarregarItem, enviar, apagar, mover, lerJSON, escreverJSON, REDIRECT };
})();
