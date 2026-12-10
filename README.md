# Arcada

A tua app de jogos retro para o iPhone (e qualquer browser). Os jogos e os saves
vivem no OneDrive (pasta Apps/Arcada); o telemóvel só guarda uma cache temporária.

## OneDrive
    Apps/Arcada/
      nes/ snes/ n64/ gb/ gba/ nds/ psx/ segaMD/   <- jogos (a pasta define a consola)
      capas/<consola>/<nome do jogo>.jpg            <- capas (opcional)
      saves/<consola>/<nome do jogo>.srm|.state     <- saves (automático)
      arcada.json                                   <- favoritos, últimos jogados, nomes

Login: OAuth com PKCE, permissão `Files.ReadWrite.AppFolder` (só a pasta da app).
O ID da app registada no Microsoft Entra fica em `config.js`.

## Ficheiros
- `index.html` — biblioteca (separadores por consola, pesquisa, favoritos, recentes, capas)
- `jogar.html` — ecrã de jogo (motor: EmulatorJS 4.2.3, a partir do CDN oficial)
- `app.js` — consolas, cache temporária (IndexedDB), metadados e saves na cloud
- `nuvem.js` — login Microsoft e acesso ao OneDrive (Graph)
- `config.js` — ID da app Microsoft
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
- Os jogos têm de vir de cópias tuas (cartuchos/discos que tens) ou ser homebrew.
