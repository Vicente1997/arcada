// Arcada — ligação ao Dropbox (API v2).
// Login: OAuth 2.0 com PKCE, sem servidor e sem segredo. A app só vê a sua pasta (Apps/Arcada).
// Os itens devolvidos são normalizados: {id, name, size, eTag, file, caminho}
//   caminho = relativo à pasta da app, ex. "snes/Jogo.sfc".

const Nuvem = (() => {
  const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
  const TESTE = LOCAL ? lerLS('arcada.teste.api') : null;   // servidor simulado, só em testes locais
  const AUTH = 'https://www.dropbox.com/oauth2/authorize';
  const API = TESTE || 'https://api.dropboxapi.com';
  const CONTEUDO = TESTE || 'https://content.dropboxapi.com';
  const REDIRECT = location.origin + location.pathname.replace(/[^/]*$/, '');
  const PEDACO = 8 * 1024 * 1024;      // envio em pedaços de 8 MiB para ficheiros grandes
  const WEB = 'https://www.dropbox.com/home/Apps';

  function lerLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function gravarLS(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }

  // ---------- Autenticação ----------
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const aleatorio = (n = 32) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); };
  const tokens = () => { try { return JSON.parse(lerLS('arcada.tokens') || 'null'); } catch (e) { return null; } };

  const configurado = () => !!(DROPBOX_APP_KEY || TESTE);
  const ligado = () => !!tokens();

  async function entrar() {
    if (!DROPBOX_APP_KEY) throw new Error('Falta a DROPBOX_APP_KEY em config.js');
    const verifier = aleatorio(48), state = aleatorio(16);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    gravarLS('arcada.pkce', JSON.stringify({ verifier, state }));
    const p = new URLSearchParams({
      client_id: DROPBOX_APP_KEY, response_type: 'code', redirect_uri: REDIRECT, token_access_type: 'offline',
      code_challenge: challenge, code_challenge_method: 'S256', state,
    });
    location.assign(AUTH + '?' + p);
  }

  // Login por código (para a app instalada no iPhone): o Dropbox mostra um código que se cola na Arcada.
  // Prepara o link com antecedência para o abrir de forma síncrona no toque (senão o iOS bloqueia).
  async function linkCodigo() {
    if (!DROPBOX_APP_KEY) throw new Error('Falta a DROPBOX_APP_KEY em config.js');
    let pk = JSON.parse(lerLS('arcada.pkceCodigo') || 'null');
    if (!pk) { pk = { verifier: aleatorio(48) }; gravarLS('arcada.pkceCodigo', JSON.stringify(pk)); }
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pk.verifier)));
    return AUTH + '?' + new URLSearchParams({
      client_id: DROPBOX_APP_KEY, response_type: 'code', token_access_type: 'offline', code_challenge: challenge, code_challenge_method: 'S256',
    });
  }
  async function confirmarCodigo(codigo) {
    const pk = JSON.parse(lerLS('arcada.pkceCodigo') || 'null');
    if (!pk) throw new Error('Toca primeiro em "Obter código".');
    try {
      await pedirToken({ grant_type: 'authorization_code', code: codigo.trim(), code_verifier: pk.verifier });
    } catch (e) {
      throw new Error(e.codigo === 'invalid_grant' ? 'Código inválido ou já usado. Pede um código novo.' : e.message);
    }
    gravarLS('arcada.pkceCodigo', null);
  }

  // Ligar outro aparelho sem passar pelo Dropbox: o aparelho já ligado passa a sua ligação (refresh token)
  // num link/QR para a Arcada. Todos os aparelhos ligados assim partilham a mesma ligação.
  function linkLigar() {
    const t = tokens();
    if (!t?.refresh) return null;
    return REDIRECT + '#ligar=' + b64url(new TextEncoder().encode(t.refresh));
  }
  async function ligarComLink(texto) {
    const m = String(texto || '').match(/#ligar=([A-Za-z0-9_-]+)/);
    if (!m) throw new Error('Isto não é um link da Arcada para ligar aparelhos.');
    let refresh;
    try { refresh = new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))); }
    catch (e) { throw new Error('O link está incompleto. Copia-o outra vez.'); }
    try {
      await pedirToken({ grant_type: 'refresh_token', refresh_token: refresh });
    } catch (e) {
      throw new Error(e.codigo === 'invalid_grant' ? 'Esta ligação já não é válida (alguém carregou em "Desligar todos os aparelhos"). Liga pelo Dropbox.' : e.message);
    }
  }
  // Chamar ao abrir a app: liga se a página foi aberta com um link #ligar=…
  async function tratarLinkLigar() {
    if (!location.hash.startsWith('#ligar=')) return false;
    const h = location.hash;
    history.replaceState(null, '', location.pathname + location.search);   // o link não fica no histórico
    await ligarComLink(h);
    return true;
  }

  // todos = false: só esquece a ligação neste aparelho (os outros continuam ligados).
  // todos = true: cancela a ligação no Dropbox, o que desliga todos os aparelhos que a partilham.
  function sair(todos) {
    const t = tokens();
    if (todos && t && !TESTE) fetch(API + '/2/auth/token/revoke', { method: 'POST', headers: { Authorization: 'Bearer ' + t.access } }).catch(() => {});
    gravarLS('arcada.tokens', null);
    gravarLS('arcada.pastasOK', null);
  }

  async function pedirToken(params) {
    const r = await fetch(API + '/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: DROPBOX_APP_KEY, ...params }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error_description || d.error || 'Falha no login'); e.codigo = d.error; throw e; }
    gravarLS('arcada.tokens', JSON.stringify({
      access: d.access_token, refresh: d.refresh_token || params.refresh_token || tokens()?.refresh, expira: Date.now() + ((d.expires_in || 14400) - 120) * 1000,
    }));
  }

  // Chamar ao abrir a app: trata o regresso do login do Dropbox (?code=...).
  async function tratarRetorno() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    history.replaceState(null, '', REDIRECT);
    if (q.get('error')) throw new Error(q.get('error') === 'access_denied' ? 'Não deste acesso ao Dropbox.' : (q.get('error_description') || q.get('error')));
    const pk = JSON.parse(lerLS('arcada.pkce') || 'null');
    gravarLS('arcada.pkce', null);
    if (!pk || pk.state !== q.get('state')) throw new Error('O login não foi reconhecido. Tenta outra vez.');
    await pedirToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: pk.verifier });
    return true;
  }

  async function token(forcar) {
    const t = tokens();
    if (!t) throw erroSessao();
    if (TESTE) return t.access;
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
  function erroSessao() { const e = new Error('Sessão do Dropbox expirada'); e.sessao = true; return e; }

  // ---------- Pedidos ----------
  // O cabeçalho Dropbox-API-Arg só aceita ASCII: escapar acentos e afins como \uXXXX.
  const arg = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  // "snes/Jogo.sfc" -> "/snes/Jogo.sfc"; ids ("id:...") passam como estão.
  const p = c => !c ? '' : c.startsWith('id:') ? c : '/' + c.replace(/^\/+/, '');

  async function pedido(url, opts = {}, tentativa = 0) {
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + await token(tentativa === 1), ...(opts.headers || {}) } });
    if (r.status === 401 && tentativa === 0) return pedido(url, opts, 1);
    if ((r.status === 429 || r.status === 503) && tentativa < 3) {
      await new Promise(ok => setTimeout(ok, (+r.headers.get('Retry-After') || 2) * 1000));
      return pedido(url, opts, tentativa + 1);
    }
    return r;
  }
  async function erroDe(r) {
    const d = await r.json().catch(() => ({}));
    const e = new Error(`O Dropbox respondeu ${r.status}${d.error_summary ? ' (' + d.error_summary + ')' : ''}`);
    e.resumo = d.error_summary || ''; e.status = r.status;
    if (/insufficient_space/.test(e.resumo)) e.message = 'O teu Dropbox está cheio';
    return e;
  }
  const naoExiste = e => e.status === 409 && /not_found/.test(e.resumo);

  // Chamada RPC (JSON -> JSON). Devolve null se o caminho não existir.
  async function rpc(rota, corpo) {
    const r = await pedido(API + '/2/' + rota, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? null),
    });
    if (r.ok) return r.json();
    const e = await erroDe(r);
    if (naoExiste(e)) return null;
    throw e;
  }

  const norm = m => m && ({
    id: m.id, name: m.name, size: m.size || 0, eTag: m.rev || null, file: m['.tag'] ? m['.tag'] === 'file' : 'rev' in m,
    caminho: (m.path_display || '').replace(/^\//, ''),
  });

  async function prepararPastas(nomes) {
    if (lerLS('arcada.pastasOK') === nomes.join(',')) return;
    await Promise.all(nomes.map(async nome => {
      const r = await pedido(API + '/2/files/create_folder_v2', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p(nome), autorename: false }),
      });
      if (r.ok) return;
      const e = await erroDe(r);
      if (!(e.status === 409 && /conflict/.test(e.resumo))) throw e;
    }));
    gravarLS('arcada.pastasOK', nomes.join(','));
  }

  async function listar(pasta) {
    let d = await rpc('files/list_folder', { path: p(pasta), limit: 2000 });
    const itens = [];
    while (d) {
      itens.push(...d.entries.filter(e => e['.tag'] !== 'deleted').map(norm));
      d = d.has_more ? await rpc('files/list_folder/continue', { cursor: d.cursor }) : null;
    }
    return itens;
  }

  const item = async caminho => norm(await rpc('files/get_metadata', { path: p(caminho) }));
  const itemPorId = id => item(id);
  const link = async id => (await rpc('files/get_temporary_link', { path: p(id) }))?.link || null;   // válido 4 horas

  // Descarrega um item normalizado (ou um caminho) com progresso. Devolve Blob, ou null se não existir.
  async function descarregarItem(it, progresso) {
    const alvo = typeof it === 'string' ? p(it) : (it.id || p(it.caminho));
    const r = await pedido(CONTEUDO + '/2/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': arg({ path: alvo }) } });
    if (!r.ok) {
      const e = await erroDe(r);
      if (naoExiste(e)) return null;
      throw e;
    }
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
  const descarregar = (caminho, progresso) => descarregarItem(caminho, progresso);

  // Lê só os primeiros n bytes de um ficheiro (para reconhecer a consola) e corta a transferência.
  async function inicio(it, n) {
    const alvo = typeof it === 'string' ? p(it) : (it.id || p(it.caminho));
    const r = await pedido(CONTEUDO + '/2/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': arg({ path: alvo }) } });
    if (!r.ok) throw await erroDe(r);
    const leitor = r.body.getReader();
    const out = new Uint8Array(n); let k = 0;
    while (k < n) {
      const { done, value } = await leitor.read();
      if (done) break;
      const parte = value.subarray(0, n - k);
      out.set(parte, k); k += parte.length;
    }
    leitor.cancel().catch(() => {});
    return out.subarray(0, k);
  }

  async function conteudo(rota, argumento, corpo) {
    const r = await pedido(CONTEUDO + '/2/' + rota, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': arg(argumento) }, body: corpo,
    });
    if (!r.ok) throw await erroDe(r);
    const t = await r.text();
    return t ? JSON.parse(t) : {};
  }

  // Envia (substituindo se já existir). Devolve o item normalizado.
  async function enviar(caminho, blob, progresso) {
    const commit = { path: p(caminho), mode: 'overwrite', autorename: false, mute: true };
    if (blob.size <= PEDACO) {
      const m = await conteudo('files/upload', commit, blob);
      progresso?.(blob.size, blob.size);
      return norm(m);
    }
    const { session_id } = await conteudo('files/upload_session/start', { close: false }, blob.slice(0, PEDACO));
    progresso?.(PEDACO, blob.size);
    let ini = PEDACO;
    for (; ini + PEDACO < blob.size; ini += PEDACO) {
      await conteudo('files/upload_session/append_v2', { cursor: { session_id, offset: ini }, close: false }, blob.slice(ini, ini + PEDACO));
      progresso?.(ini + PEDACO, blob.size);
    }
    const m = await conteudo('files/upload_session/finish', { cursor: { session_id, offset: ini }, commit }, blob.slice(ini));
    progresso?.(blob.size, blob.size);
    return norm(m);
  }

  async function apagar(id) {
    await rpc('files/delete_v2', { path: p(id) });   // se já não existir, não faz mal
  }

  async function mover(id, pastaDestino, novoNome) {
    const atual = await item(id);
    if (!atual) throw new Error('O ficheiro já não existe no Dropbox');
    const d = await rpc('files/move_v2', { from_path: p(id), to_path: p(pastaDestino + '/' + (novoNome || atual.name)), autorename: true });
    return norm(d.metadata);
  }

  async function lerJSON(caminho) {
    const b = await descarregar(caminho);
    if (!b) return null;
    try { return JSON.parse(await b.text()); } catch (e) { return null; }
  }
  const escreverJSON = (caminho, obj) => enviar(caminho, new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));

  return { configurado, ligado, entrar, linkCodigo, confirmarCodigo, linkLigar, ligarComLink, tratarLinkLigar, sair, tratarRetorno, prepararPastas, listar, item, itemPorId, link,
    descarregar, descarregarItem, inicio, enviar, apagar, mover, lerJSON, escreverJSON, REDIRECT, WEB };
})();
