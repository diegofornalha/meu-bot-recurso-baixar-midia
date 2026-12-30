# Baixar vídeo e áudio no Navegador do meu-bot

Um **recurso** do [meu-bot](https://github.com/diegofornalha/meu-bot): põe um ⬇ na barra do Navegador quando a página
aberta carrega um vídeo ou um áudio, e baixa para a pasta Downloads do computador.

- Funciona com arquivos diretos (MP4, WebM, MP3…) e com transmissões HLS (`.m3u8`), na melhor qualidade que o site
  oferece.
- O download usa o seu login no site: vale para o que você já consegue assistir.
- Transmissão HLS sai em `.mp4` quando o ffmpeg está instalado no computador; sem ele, fica em `.ts` (abre no VLC ou
  no IINA), e a lista avisa.
- Vídeo protegido por DRM e transmissão ao vivo **não** são baixados: a linha diz o motivo.

## Como ligar

No meu-bot, abra **Configurações › Recursos** e ligue "Baixar vídeo e áudio no Navegador". Vale na hora, sem reabrir o
app. O recurso vem desligado; para tirar o ⬇, é só desligar no mesmo lugar.

A seção "Recursos" só aparece no app que leva este recurso. Não há o que instalar: ele já vem dentro do app.

## Para quem mexe no código

Recurso é código que mora num repositório próprio e entra no app **no empacotamento**, do commit aprovado no
`recursos.json` do core. Com o app aberto nada é baixado nem instalado. A regra inteira está no guia do core,
`docs/guia/recursos.md`.

```
recurso.json          id, api, rótulo, descrição e versão
codigo/main.ts        processo principal: `ativar(api)`. Acompanha as respostas das abas, guarda a lista, baixa
codigo/pagina.ts      janela: `montar(api)`. O ⬇ da barra e a lista
codigo/midia-core.ts  reconhece o arquivo de mídia e lê a lista HLS (puro)
codigo/baixar-core.ts o download: arquivo direto e HLS, com cancelamento e as recusas (sem nada do app)
codigo/visao.ts       o que cada linha da lista diz (puro)
codigo/comum.ts       o que os dois lados combinam: canais e formatos
codigo/estilo.css     o estilo da lista
contrato/             cópia dos dois arquivos de tipos do core, para o `tsc` daqui (este recurso usa a api 1)
tests/                node --test
```

O código só faz `import type` do contrato (`meu-bot/recurso-main`, `meu-bot/recurso-pagina`): tudo o que usa do app
chega por argumento. Fora isso, só os arquivos da própria `codigo/` e os módulos do Node com o prefixo `node:`. Sem
dependência npm, sem `electron`.

### Testar

```sh
npm ci
npm test
```

`tests/main.test.mjs` ativa o recurso sobre uma API de mentira e um servidor local: detectar, baixar, cancelar,
desligar no meio, HLS e a recusa de DRM.

### Ver no app

Com o repositório do core ao lado:

```sh
cd ../meu-bot
npm run build
node scripts/recursos.mjs --pasta ../meu-bot-recurso-baixar-midia   # compila contra o contrato do core
npm start                                                           # ligue em Configurações › Recursos
```

Para ver no pacote, sem instalar: `node scripts/package.mjs --variant client-staging --recurso ../meu-bot-recurso-baixar-midia`.

### Publicar uma versão

1. Suba a `versao` no `recurso.json` e no `package.json`, e crie a tag (`v0.1.0`).
2. No core, um PR troca o `commit` deste recurso no `recursos.json` pelo **hash inteiro** do commit da tag. É esse PR
   que leva a versão nova para os apps.

A pasta `contrato/` é cópia de `src/shared/ipc/recurso.ts` e `src/renderer/recursos/api.ts` do core. Quem vale é o
core: o CI deste repositório compila o recurso com o compilador de lá e avisa se as cópias ficaram para trás.

## Limites conhecidos

- DASH (`.mpd`) e sites que só entregam pedaços soltos, sem lista HLS (YouTube), não aparecem.
- Fechar a aba cancela o download dela.
- Até dois downloads ao mesmo tempo; arquivos de até 4 GB.
