# Arcada

A tua app de jogos retro para o iPhone (e qualquer browser). Os jogos ficam
guardados no próprio dispositivo, organizados por consola.

## Ficheiros
- `index.html` — biblioteca (separadores por consola, pesquisa, favoritos, recentes, capas)
- `jogar.html` — ecrã de jogo (motor: EmulatorJS 4.2.3, a partir do CDN oficial)
- `app.js` — consolas suportadas, base de dados local (IndexedDB), utilitários
- `manifest.webmanifest`, `icone*` — para instalar no ecrã principal
- `ferramentas/rom-teste.py` — gera uma ROM homebrew de NES para testes
- `teste/` — ROM de teste gerada

## Consolas (v1)
NES, SNES, N64, Game Boy/Color, GBA, DS, PS1, Mega Drive.
Para adicionar outra: uma linha em `CONSOLAS` no `app.js`.

## Testar no PC
    python -m http.server 8642 --bind 127.0.0.1
e abrir http://127.0.0.1:8642/

## Notas
- Cada consola descarrega o seu motor na primeira utilização (precisa de internet), depois fica em cache.
- PS1: usar ficheiros únicos (.chd ou .pbp). Jogos .bin+.cue devem ser postos num .zip.
- No iPhone, o Safari e a app instalada no ecrã principal têm armazenamento separado:
  instalar primeiro e importar os jogos já dentro da app.
- Os jogos têm de vir de cópias tuas (cartuchos/discos que tens) ou ser homebrew.
