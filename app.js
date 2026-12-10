// Arcada — código partilhado: consolas, base de dados (IndexedDB) e utilitários.

const EJS_DATA = 'https://cdn.emulatorjs.org/4.2.3/data/';

// Cada consola: id interno, nome, nome curto, core do EmulatorJS, extensões próprias e cor.
const CONSOLAS = [
  { id: 'nes',    nome: 'Nintendo (NES)',  curto: 'NES',  core: 'nes',    ext: ['nes', 'fds', 'unf', 'unif'], cor: '#d6403a' },
  { id: 'snes',   nome: 'Super Nintendo',  curto: 'SNES', core: 'snes',   ext: ['sfc', 'smc', 'fig', 'swc'], cor: '#7b61d9' },
  { id: 'n64',    nome: 'Nintendo 64',     curto: 'N64',  core: 'n64',    ext: ['n64', 'z64', 'v64'],        cor: '#1f9d55' },
  { id: 'gb',     nome: 'Game Boy / Color', curto: 'GB',  core: 'gb',     ext: ['gb', 'gbc'],                cor: '#8bac0f' },
  { id: 'gba',    nome: 'Game Boy Advance', curto: 'GBA', core: 'gba',    ext: ['gba'],                      cor: '#4f5fd1' },
  { id: 'nds',    nome: 'Nintendo DS',     curto: 'DS',   core: 'nds',    ext: ['nds'],                      cor: '#9aa3ad' },
  { id: 'psx',    nome: 'PlayStation',     curto: 'PS1',  core: 'psx',    ext: ['chd', 'pbp', 'm3u'],        cor: '#3a6fd8' },
  { id: 'segaMD', nome: 'Mega Drive',      curto: 'MD',   core: 'segaMD', ext: ['md', 'gen', 'smd'],         cor: '#2b2b2b' },
];

// Extensões que podem ser de várias consolas: pergunta-se ao importar.
const EXT_AMBIGUAS = ['zip', '7z', 'iso', 'bin', 'cue', 'img'];

const consola = id => CONSOLAS.find(c => c.id === id);

function extensao(nome) {
  const i = nome.lastIndexOf('.');
  return i < 0 ? '' : nome.slice(i + 1).toLowerCase();
}

function detetarConsola(nomeFicheiro) {
  const e = extensao(nomeFicheiro);
  const c = CONSOLAS.find(c => c.ext.includes(e));
  if (c) return c.id;
  if (EXT_AMBIGUAS.includes(e)) return null;   // precisa de escolha
  return undefined;                              // não suportado
}

// "Super Jogo (Europe) (En,Fr) [!].sfc" -> "Super Jogo"
function nomeLimpo(nomeFicheiro) {
  let n = nomeFicheiro.replace(/\.[^.]+$/, '');
  n = n.replace(/[_]+/g, ' ').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '');
  n = n.replace(/\s+/g, ' ').trim();
  return n || nomeFicheiro;
}

function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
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

// ---------- IndexedDB ----------
// "jogos": metadados {id, nome, consola, ficheiro, tamanho, adicionado, ultimo, vezes, fav, capa(Blob)}
// "ficheiros": o ficheiro do jogo (Blob), chave = id do jogo
const DB = (() => {
  let ligacao;
  function abrir() {
    if (ligacao) return ligacao;
    ligacao = new Promise((res, rej) => {
      const r = indexedDB.open('arcada', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('jogos')) db.createObjectStore('jogos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('ficheiros')) db.createObjectStore('ficheiros');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { ligacao = null; rej(r.error); };
    });
    return ligacao;
  }
  async function correr(lojas, modo, fn) {
    const db = await abrir();
    return new Promise((res, rej) => {
      const t = db.transaction(lojas, modo);
      let resultado;
      const pedido = fn(t);
      if (pedido) pedido.onsuccess = () => { resultado = pedido.result; };
      t.oncomplete = () => res(resultado);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('Operação cancelada'));
    });
  }
  return {
    todos: () => correr('jogos', 'readonly', t => t.objectStore('jogos').getAll()),
    jogo: id => correr('jogos', 'readonly', t => t.objectStore('jogos').get(id)),
    ficheiro: id => correr('ficheiros', 'readonly', t => t.objectStore('ficheiros').get(id)),
    guardar: jogo => correr('jogos', 'readwrite', t => { t.objectStore('jogos').put(jogo); }),
    adicionar: (jogo, blob) => correr(['jogos', 'ficheiros'], 'readwrite', t => {
      t.objectStore('jogos').put(jogo);
      t.objectStore('ficheiros').put(blob, jogo.id);
    }),
    apagar: id => correr(['jogos', 'ficheiros'], 'readwrite', t => {
      t.objectStore('jogos').delete(id);
      t.objectStore('ficheiros').delete(id);
    }),
  };
})();
