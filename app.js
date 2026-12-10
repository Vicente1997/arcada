// Arcada — código partilhado: consolas, cache local temporária, metadados e saves na cloud.

const EJS_DATA = 'https://cdn.emulatorjs.org/4.2.3/data/';

// Cada consola tem uma pasta com o seu id no Dropbox (Apps/Arcada/<id>).
const CONSOLAS = [
  { id: 'nes',    nome: 'Nintendo (NES)',   curto: 'NES',  core: 'nes',    ext: ['nes', 'fds', 'unf', 'unif'], cor: '#d6403a' },
  { id: 'snes',   nome: 'Super Nintendo',   curto: 'SNES', core: 'snes',   ext: ['sfc', 'smc', 'fig', 'swc'],  cor: '#7b61d9' },
  { id: 'n64',    nome: 'Nintendo 64',      curto: 'N64',  core: 'n64',    ext: ['n64', 'z64', 'v64'],         cor: '#1f9d55' },
  { id: 'gb',     nome: 'Game Boy / Color', curto: 'GB',   core: 'gb',     ext: ['gb', 'gbc'],                 cor: '#8bac0f' },
  { id: 'gba',    nome: 'Game Boy Advance', curto: 'GBA',  core: 'gba',    ext: ['gba'],                       cor: '#4f5fd1' },
  { id: 'nds',    nome: 'Nintendo DS',      curto: 'DS',   core: 'nds',    ext: ['nds'],                       cor: '#9aa3ad' },
  { id: 'psx',    nome: 'PlayStation',      curto: 'PS1',  core: 'psx',    ext: ['chd', 'pbp', 'm3u'],         cor: '#3a6fd8' },
  { id: 'segaMD', nome: 'Mega Drive',       curto: 'MD',   core: 'segaMD', ext: ['md', 'gen', 'smd'],          cor: '#2b2b2b' },
];
const PASTAS = [...CONSOLAS.map(c => c.id), 'saves', 'capas'];

// Extensões que podem ser de várias consolas: pergunta-se ao importar.
const EXT_AMBIGUAS = ['zip', '7z', 'iso', 'bin', 'cue', 'img'];
// Ficheiros que podem estar nas pastas mas não são jogos.
const NAO_JOGO = ['txt', 'nfo', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'sav', 'srm', 'state', 'json', 'ini', 'db', 'ds_store'];

const consola = id => CONSOLAS.find(c => c.id === id);

function extensao(nome) {
  const i = nome.lastIndexOf('.');
  return i < 0 ? '' : nome.slice(i + 1).toLowerCase();
}
const semExt = nome => nome.replace(/\.[^.]+$/, '');

function detetarConsola(nomeFicheiro) {
  const e = extensao(nomeFicheiro);
  const c = CONSOLAS.find(c => c.ext.includes(e));
  if (c) return c.id;
  if (EXT_AMBIGUAS.includes(e)) return null;   // precisa de escolha
  return undefined;                              // não suportado
}

// "Super Jogo (Europe) (En,Fr) [!].sfc" -> "Super Jogo"
function nomeLimpo(nomeFicheiro) {
  let n = semExt(nomeFicheiro);
  n = n.replace(/[_]+/g, ' ').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '');
  n = n.replace(/\s+/g, ' ').trim();
  return n || nomeFicheiro;
}

function tamanho(bytes) {
  if (!bytes && bytes !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < u.length - 1) { bytes /= 1024; i++; }
  return bytes.toFixed(i > 1 ? 1 : 0).replace('.', ',') + ' ' + u[i];
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const LS = {
  ler(k, padrao) { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (e) { return padrao; } },
  gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

// ---------- IndexedDB local ----------
// "cache": jogos descarregados temporariamente {id, dados, eTag, tamanho, usado}
// "pendentes": saves que falharam o envio (sem rede) {caminho, dados}
// Guarda-se ArrayBuffer e não Blob: no iOS, Blobs guardados no IndexedDB às vezes perdem o ficheiro
// ("The object can not be found here").
const DB = (() => {
  let ligacao;
  function abrir() {
    if (ligacao) return ligacao;
    ligacao = new Promise((res, rej) => {
      const r = indexedDB.open('arcada', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const velho of ['jogos', 'ficheiros']) if (db.objectStoreNames.contains(velho)) db.deleteObjectStore(velho);
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pendentes')) db.createObjectStore('pendentes', { keyPath: 'caminho' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { ligacao = null; rej(r.error); };
    });
    return ligacao;
  }
  async function correr(loja, modo, fn) {
    const db = await abrir();
    return new Promise((res, rej) => {
      const t = db.transaction(loja, modo);
      let resultado;
      const pedido = fn(t.objectStore(loja));
      if (pedido) pedido.onsuccess = () => { resultado = pedido.result; };
      t.oncomplete = () => res(resultado);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('Operação cancelada'));
    });
  }
  return {
    obter: (loja, k) => correr(loja, 'readonly', s => s.get(k)),
    todos: (loja) => correr(loja, 'readonly', s => s.getAll()),
    chaves: (loja) => correr(loja, 'readonly', s => s.getAllKeys()),
    por: (loja, v) => correr(loja, 'readwrite', s => { s.put(v); }),
    apagar: (loja, k) => correr(loja, 'readwrite', s => { s.delete(k); }),
  };
})();

// ---------- Cache temporária de jogos ----------
const Cache = {
  limite() { return LS.ler('arcada.limite', 2 * 1024 ** 3); },   // bytes; 0 = só o jogo atual
  async ids() { try { return new Set(await DB.chaves('cache')); } catch (e) { return new Set(); } },
  // Devolve o jogo guardado (Blob em memória), ou null se não houver ou estiver estragado.
  async obter(id, eTag) {
    let c;
    try { c = await DB.obter('cache', id); } catch (e) { return null; }
    if (!c || (eTag && c.eTag && c.eTag !== eTag)) return null;
    let dados;
    try { dados = c.dados || await c.blob.arrayBuffer(); }   // c.blob: formato antigo
    catch (e) { await DB.apagar('cache', id).catch(() => {}); return null; }   // cópia perdida pelo iOS: descarrega outra vez
    if (!dados || dados.byteLength !== c.tamanho) { await DB.apagar('cache', id).catch(() => {}); return null; }
    DB.por('cache', { id, eTag: c.eTag, dados, tamanho: c.tamanho, usado: Date.now() }).catch(() => {});
    return new Blob([dados]);
  },
  async guardar(id, eTag, blob) {
    const dados = await blob.arrayBuffer();
    await DB.por('cache', { id, eTag, dados, tamanho: dados.byteLength, usado: Date.now() });
    await this.arrumar(id);
  },
  // Remove os jogos usados há mais tempo até caber no limite (nunca o jogo atual).
  async arrumar(manter) {
    const todos = (await DB.todos('cache')).sort((a, b) => b.usado - a.usado);
    let usado = 0;
    for (const c of todos) {
      usado += c.tamanho;
      if (c.id !== manter && usado > this.limite()) { await DB.apagar('cache', c.id); usado -= c.tamanho; }
    }
  },
  async total() { return (await DB.todos('cache')).reduce((s, c) => s + c.tamanho, 0); },
  async limpar(exceto) { for (const k of await DB.chaves('cache')) if (k !== exceto) await DB.apagar('cache', k); },
  remover: id => DB.apagar('cache', id),
};

// ---------- Metadados na cloud (Apps/Arcada/arcada.json) ----------
// { jogos: { "snes/Jogo.sfc": { fav, ultimo, vezes, nome } } }
const Meta = {
  local() { return LS.ler('arcada.meta', { jogos: {} }); },
  async carregar() {
    const m = await Nuvem.lerJSON('arcada.json');
    if (m && m.jogos) LS.gravar('arcada.meta', m);
    return m && m.jogos ? m : this.local();
  },
  // Lê da cloud, aplica a alteração e volta a gravar (evita perder mudanças de outro dispositivo).
  async alterar(caminho, fn) {
    let m;
    try { m = await Nuvem.lerJSON('arcada.json'); } catch (e) { m = null; }
    if (!m || !m.jogos) m = this.local();
    m.jogos[caminho] = fn({ ...(m.jogos[caminho] || {}) });
    LS.gravar('arcada.meta', m);
    try { await Nuvem.escreverJSON('arcada.json', m); } catch (e) { LS.gravar('arcada.metaPendente', true); }
    return m;
  },
  async renomearChave(de, para) {
    await this.alterar(para, () => ({ ...(this.local().jogos[de] || {}) }));
    await this.alterar(de, () => undefined);
  },
};

// ---------- Saves na cloud (Apps/Arcada/saves/<consola>/<jogo>.srm|.state) ----------
const Saves = {
  caminho: (cons, ficheiro, tipo) => `saves/${cons}/${semExt(ficheiro)}.${tipo}`,
  // Envia; se não houver rede, guarda para enviar depois.
  async enviar(caminho, dados) {
    const blob = dados instanceof Blob ? dados : new Blob([dados]);
    try {
      await Nuvem.enviar(caminho, blob);
      await DB.apagar('pendentes', caminho).catch(() => {});
      return true;
    } catch (e) {
      try { await DB.por('pendentes', { caminho, dados: await blob.arrayBuffer(), quando: Date.now() }); } catch (e2) {}
      return false;
    }
  },
  // Save pendente -> Blob (aceita o formato antigo, com Blob guardado).
  async blobDe(p) { return new Blob([p.dados || await p.blob.arrayBuffer()]); },
  async enviarPendentes() {
    let n = 0;
    for (const p of await DB.todos('pendentes').catch(() => [])) {
      let blob;
      try { blob = await this.blobDe(p); } catch (e) { await DB.apagar('pendentes', p.caminho).catch(() => {}); continue; }   // perdido pelo iOS
      try { await Nuvem.enviar(p.caminho, blob); await DB.apagar('pendentes', p.caminho); n++; } catch (e) { break; }
    }
    if (LS.ler('arcada.metaPendente', false)) {
      try { await Nuvem.escreverJSON('arcada.json', Meta.local()); LS.gravar('arcada.metaPendente', false); } catch (e) {}
    }
    return n;
  },
};

// Hash rápido (FNV-1a) para saber se um save mudou.
function impressao(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16) + ':' + bytes.length;
}

// ---------- Capas automáticas (arquivo público libretro-thumbnails, o mesmo do RetroArch) ----------
// Procura pelo nome do ficheiro. Os nomes do arquivo seguem o No-Intro/Redump,
// ex. "Pokemon - Emerald Version (USA, Europe)"; também aceita nomes aproximados ("Pokemon Emerald").
const Capas = {
  REPOS: {
    nes: ['Nintendo_-_Nintendo_Entertainment_System'], snes: ['Nintendo_-_Super_Nintendo_Entertainment_System'],
    n64: ['Nintendo_-_Nintendo_64'], gb: ['Nintendo_-_Game_Boy', 'Nintendo_-_Game_Boy_Color'],
    gba: ['Nintendo_-_Game_Boy_Advance'], nds: ['Nintendo_-_Nintendo_DS'], psx: ['Sony_-_PlayStation'],
    segaMD: ['Sega_-_Mega_Drive_-_Genesis'],
  },
  memoria: {},
  // Lista de nomes de capas de um sistema (guardada 30 dias no telemóvel).
  indice(repo) {
    if (this.memoria[repo]) return this.memoria[repo];
    return this.memoria[repo] = (async () => {
      const guardado = LS.ler('arcada.capas.' + repo, null);
      if (guardado && Date.now() - guardado.t < 30 * 864e5) return guardado.nomes;
      try {
        const api = 'https://api.github.com/repos/libretro-thumbnails/' + repo + '/git/trees/';
        const raiz = await (await fetch(api + 'master')).json();
        const sha = raiz.tree?.find(t => t.path === 'Named_Boxarts')?.sha;
        if (!sha) throw new Error('sem Named_Boxarts');
        const arv = await (await fetch(api + sha)).json();
        const nomes = arv.tree.filter(t => t.mode === '100644' && t.path.endsWith('.png')).map(t => t.path.slice(0, -4));
        try { LS.gravar('arcada.capas.' + repo, { t: Date.now(), nomes }); } catch (e) {}
        return nomes;
      } catch (e) {
        delete this.memoria[repo];
        return guardado?.nomes || [];   // sem rede ou limite do GitHub: usa o que houver
      }
    })();
  },
  url: (repo, nome) => `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(nome + '.png')}`,
  norm: s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/&/g, ' and ').replace(/\b(the|version|edition)\b/g, ' ').replace(/[^a-z0-9]/g, ''),
  pontos(nome) {
    let p = 0;
    if (/Europe/.test(nome)) p += 2;
    if (/USA|World/.test(nome)) p += 1;
    if (/Portugal|\bPt\b/.test(nome)) p += 3;
    if (/Alternate|Beta|Proto|Demo|Sample|Kiosk|Rev \d|Virtual Console/i.test(nome)) p -= 5;
    return p;
  },
  async encontrar(cons, ficheiro) {
    const base = semExt(ficheiro).replace(/[&*/:`<>?\\|"]/g, '_');
    const alvo = this.norm(base);
    if (alvo.length < 3) return null;
    let melhor = null;
    for (const repo of this.REPOS[cons] || []) {
      const nomes = await this.indice(repo);
      if (nomes.includes(base)) return this.url(repo, base);
      for (const n of nomes) {
        const nn = this.norm(n);
        let dif;
        if (nn === alvo) dif = 0;
        else if (alvo.length >= 6 && (nn.startsWith(alvo) || alvo.startsWith(nn)) && Math.min(nn.length, alvo.length) >= 6) dif = Math.abs(nn.length - alvo.length);
        else continue;
        const pont = this.pontos(n) - dif * 2;
        if (!melhor || dif < melhor.dif || (dif === melhor.dif && pont > melhor.pont)) melhor = { dif, pont, url: this.url(repo, n) };
      }
    }
    return melhor && melhor.dif <= 12 ? melhor.url : null;
  },
};
