// O recurso inteiro do lado do processo principal, ativado como o app ativa: `ativar(api)` sobre uma API de mentira
// (mesmos nomes do contrato) e um servidor local no lugar do site. O que a janela veria são os avisos publicados.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { ativar } = createRequire(import.meta.url)("../.compilado/main/codigo/main.js");

const VIDEO = Buffer.alloc(300_000, 7);
const seg = (n) => Buffer.from(`pedaco-${n};`.repeat(2000));
let servidor, base;
const rotas = {
  "/video.mp4": (_q, res) => { res.writeHead(200, { "content-type": "video/mp4", "content-length": VIDEO.length }); res.end(VIDEO); },
  "/lento.mp4": (_q, res) => { res.writeHead(200, { "content-type": "video/mp4" }); res.write(Buffer.alloc(60_000)); /* nunca termina */ },
  "/hls/master.m3u8": (_q, res) => res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360\nbaixa.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720\nalta.m3u8\n"),
  "/hls/baixa.m3u8": (_q, res) => res.end("#EXTM3U\n#EXTINF:4,\nb0.ts\n#EXT-X-ENDLIST\n"),
  "/hls/alta.m3u8": (_q, res) => res.end("#EXTM3U\n#EXTINF:4,\na0.ts\n#EXTINF:4,\na1.ts\n#EXT-X-ENDLIST\n"),
  "/hls/a0.ts": (_q, res) => res.end(seg(0)),
  "/hls/a1.ts": (_q, res) => res.end(seg(1)),
  "/drm/master.m3u8": (_q, res) => res.end('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://chave",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\nx.ts\n#EXT-X-ENDLIST\n'),
};
before(async () => {
  servidor = http.createServer((q, res) => { const r = rotas[new URL(q.url, "http://x").pathname]; if (r) r(q, res); else { res.writeHead(404); res.end(); } });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => { servidor.closeAllConnections(); servidor.close(); });

const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(cond, oQue, ms = 8000) { const fim = Date.now() + ms; for (;;) { const v = cond(); if (v) return v; if (Date.now() > fim) throw new Error(`esperei demais: ${oQue}`); await dorme(20); } }

/** O app de mentira: guarda o que o recurso registrou e publicou, e deixa o teste fazer o papel do Navegador. */
function app() {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "baixar-midia-main-"));
  const canais = new Map(), ouvintes = { resposta: [], navegou: [], fechou: [] }, publicado = [], logs = [], mostrados = [], pedidos = [], titulos = new Map();
  const api = {
    pastaDados: path.join(pasta, "dados"), pastaDownloads: path.join(pasta, "Downloads"),
    log: (l) => logs.push(l),
    canal: (nome, h) => canais.set(nome, h),
    publicar: (maquina, payload) => publicado.push({ maquina, ...structuredClone(payload) }),
    mostrarArquivo: (c) => mostrados.push(c),
    navegador: {
      aoResponder: (tipos, f) => ouvintes.resposta.push({ tipos, f }),
      aoNavegar: (f) => ouvintes.navegou.push(f),
      aoFechar: (f) => ouvintes.fechou.push(f),
      aba: (maquina, aba) => (titulos.has(`${maquina}:${aba}`) ? { url: `${base}/pagina`, titulo: titulos.get(`${maquina}:${aba}`) } : null),
      // Como a sessão do Navegador faria, com o http do Node; o Referer e os cookies são do core, aqui só se anota a página.
      buscar: (maquina, url, opc = {}) => new Promise((resolve, reject) => {
        pedidos.push({ maquina, caminho: new URL(url).pathname, pagina: opc.pagina ?? null });
        const req = http.get(url, { headers: opc.cabecalhos ?? {} }, (res) => resolve({ status: res.statusCode, url, cabecalhos: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), corpo: res }));
        req.on("error", reject);
        opc.sinal?.addEventListener("abort", () => req.destroy(new Error("abortado")), { once: true });
      }),
    },
  };
  const vivo = ativar(api);
  const responder = (maquina, aba, caminho, tipo, cabecalhos) => { for (const o of ouvintes.resposta) if (o.tipos.includes(tipo)) o.f({ maquina, aba, url: base + caminho, status: 200, tipo, cabecalhos, pagina: `${base}/pagina` }); };
  return {
    pasta, canais, publicado, logs, mostrados, pedidos, titulos, vivo, responder,
    video: (maquina, aba, caminho = "/video.mp4") => responder(maquina, aba, caminho, "media", { "content-type": ["video/mp4"], "content-length": [String(VIDEO.length)] }),
    lista: (caminho, maquina, aba) => responder(maquina, aba, caminho, "xhr", { "content-type": ["application/vnd.apple.mpegurl"] }),
    navegou: (maquina, aba) => { for (const f of ouvintes.navegou) f({ maquina, aba }); },
    fechou: (maquina, aba) => { for (const f of ouvintes.fechou) f({ maquina, aba }); },
    chamar: (nome, maquina, payload) => canais.get(nome)({ maquina }, payload),
    /** O último aviso publicado para a aba. */
    ultimo: (aba) => publicado.findLast((p) => p.aba === aba),
    parciais: () => (fs.existsSync(api.pastaDownloads) ? fs.readdirSync(api.pastaDownloads).filter((n) => n.endsWith(".parcial")) : []),
    fim: () => { vivo.encerrar(); fs.rmSync(pasta, { recursive: true, force: true }); },
  };
}

test("registra os quatro canais e acompanha mídia e XHR; a resposta que não é mídia não vira linha", async () => {
  const a = app();
  try {
    assert.deepEqual([...a.canais.keys()].sort(), ["baixar", "cancelar", "lista", "mostrar"]);
    a.responder("pod", 7, "/dados.json", "xhr", { "content-type": ["application/json"] });
    await dorme(300);
    assert.deepEqual(a.publicado, []);
    assert.deepEqual(await a.chamar("lista", "pod", null), {});
  } finally { a.fim(); }
});

test("vídeo da página: aparece com o título da aba, baixa para a pasta Downloads e o arquivo é mostrado pelo caminho gravado", async () => {
  const a = app();
  try {
    a.titulos.set("pod:7", "Aula 3: introdução");
    a.video("pod", 7);
    const aviso = await ate(() => a.ultimo(7), "o aviso da aba");
    assert.equal(aviso.maquina, "pod");
    assert.equal(aviso.itens.length, 1);
    const [m] = aviso.itens;
    assert.deepEqual({ tipo: m.tipo, nome: m.nome, recusa: m.recusa, baixa: m.baixa }, { tipo: "arquivo", nome: "Aula 3 introdução.mp4", recusa: null, baixa: null });
    assert.match(m.detalhe, /^MP4 · 293 KB · 127\.0\.0\.1$/);
    assert.equal(JSON.stringify(aviso).includes("/video.mp4"), false, "o endereço da mídia não vai para a janela");
    assert.deepEqual(Object.keys(await a.chamar("lista", "pod", null)), ["7"]);

    // Só a máquina dona da aba mexe nela, e o pedido tem de ter o formato certo.
    assert.deepEqual(await a.chamar("lista", "outra", null), {});
    await assert.rejects(() => a.chamar("baixar", "outra", { aba: 7, id: m.id }), /essa mídia não está mais na lista/);
    await assert.rejects(() => a.chamar("baixar", "pod", { aba: 7, id: "nao-existe" }), /essa mídia não está mais na lista/);
    for (const torto of [null, "x", { aba: "7", id: m.id }, { aba: 7 }, { aba: 7.5, id: m.id }, [7, m.id]]) await assert.rejects(() => a.chamar("baixar", "pod", torto), /pedido inválido/);
    await assert.rejects(() => a.chamar("mostrar", "pod", { aba: 7, id: m.id }), /o arquivo não está mais na pasta Downloads/, "antes de baixar não há o que mostrar");
    assert.deepEqual(a.pedidos, [], "nenhuma recusa foi à rede");

    assert.equal(await a.chamar("baixar", "pod", { aba: 7, id: m.id }), null);
    const pronto = await ate(() => { const b = a.ultimo(7)?.itens[0]?.baixa; return b?.estado === "pronto" && b; }, "o download terminar");
    const arquivo = path.join(a.pasta, "Downloads", "Aula 3 introdução.mp4");
    assert.deepEqual(fs.readFileSync(arquivo), VIDEO);
    assert.equal(pronto.recebido, VIDEO.length);
    assert.deepEqual(a.pedidos, [{ maquina: "pod", caminho: "/video.mp4", pagina: `${base}/pagina` }], "pela sessão da máquina, em nome da página");
    assert.deepEqual(a.parciais(), []);
    await a.chamar("mostrar", "pod", { aba: 7, id: m.id });
    assert.deepEqual(a.mostrados, [arquivo]);
    await assert.rejects(() => a.chamar("mostrar", "outra", { aba: 7, id: m.id }), /essa mídia não está mais na lista/);

    // A aba vai para outra página: o que foi baixado fica, com o nome do arquivo; o resto some.
    a.video("pod", 7, "/outro.mp4");
    await ate(() => a.ultimo(7).itens.length === 2, "o segundo vídeo");
    a.titulos.set("pod:7", "Outro site");
    a.navegou("pod", 7);
    await ate(() => a.ultimo(7).itens.length === 1, "a lista depois de navegar");
    assert.deepEqual(a.ultimo(7).itens.map((i) => [i.nome, i.baixa?.estado]), [["Aula 3 introdução.mp4", "pronto"]]);
    // Baixar de novo não grava por cima.
    await a.chamar("baixar", "pod", { aba: 7, id: m.id });
    await ate(() => fs.existsSync(path.join(a.pasta, "Downloads", "Aula 3 introdução (2).mp4")), "o segundo arquivo");
    fs.rmSync(arquivo);
    // Fechar a aba tira a lista.
    a.fechou("pod", 7);
    assert.deepEqual(await a.chamar("lista", "pod", null), {});
  } finally { a.fim(); }
});

test("cancelar no meio e desligar o recurso no meio: o download para, sem sobra na pasta e sem aviso depois de encerrado", async () => {
  const a = app();
  try {
    a.titulos.set("pod:3", "Vídeo grande");
    a.video("pod", 3, "/lento.mp4");
    const [m] = (await ate(() => a.ultimo(3), "o aviso")).itens;
    await a.chamar("baixar", "pod", { aba: 3, id: m.id });
    await ate(() => (a.ultimo(3).itens[0].baixa?.recebido ?? 0) > 0 && a.parciais().length === 1, "o download começar");
    await a.chamar("cancelar", "pod", { aba: 3, id: m.id });
    const cancelado = await ate(() => { const b = a.ultimo(3).itens[0].baixa; return b.estado !== "baixando" && b; }, "o cancelamento");
    assert.deepEqual([cancelado.estado, cancelado.erro], ["cancelado", null]);
    await ate(() => a.parciais().length === 0, "o parcial sumir");

    await a.chamar("baixar", "pod", { aba: 3, id: m.id });
    await ate(() => a.parciais().length === 1, "o segundo download começar");
    a.vivo.encerrar();
    await ate(() => a.parciais().length === 0, "o parcial sumir depois de desligar");
    const antes = a.publicado.length;
    await dorme(400);
    assert.equal(a.publicado.length, antes, "desligado não publica mais nada");
  } finally { a.fim(); }
});

test("transmissão HLS: uma linha só com a qualidade, as listas filhas de fora; DRM é recusado sem baixar nada", async () => {
  const a = app();
  try {
    a.titulos.set("pod:5", "Transmissão gravada");
    a.lista("/hls/master.m3u8", "pod", 5);
    const resumida = await ate(() => { const i = a.ultimo(5)?.itens; return i?.length === 1 && /720p/.test(i[0].detalhe) && i[0]; }, "a transmissão resumida");
    assert.deepEqual([resumida.tipo, resumida.nome, resumida.recusa], ["hls", "Transmissão gravada", null]);
    assert.match(resumida.detalhe, /^HLS · 720p · 8 s · 127\.0\.0\.1$/);
    // O player busca depois a lista da qualidade que escolheu: não vira outra linha.
    a.lista("/hls/alta.m3u8", "pod", 5);
    await dorme(300);
    assert.equal(a.ultimo(5).itens.length, 1);
    await a.chamar("baixar", "pod", { aba: 5, id: resumida.id });
    const pronto = await ate(() => { const b = a.ultimo(5).itens[0].baixa; return b && !["baixando", "juntando"].includes(b.estado) && b; }, "a transmissão baixar", 30_000);
    assert.equal(pronto.estado, "pronto", pronto.erro ?? "");
    // Os pedaços deste teste não são vídeo de verdade: sem ffmpeg, ou com ele recusando, fica o .ts que veio, inteiro
    // e na ordem, com a nota dizendo o que é. Um arquivo só e nenhum parcial.
    const gravados = fs.readdirSync(path.join(a.pasta, "Downloads"));
    assert.deepEqual(gravados, ["Transmissão gravada.ts"]);
    assert.deepEqual(fs.readFileSync(path.join(a.pasta, "Downloads", gravados[0])), Buffer.concat([seg(0), seg(1)]));
    assert.match(pronto.nota, /\.ts/);
    assert.ok(a.pedidos.every((p) => p.maquina === "pod" && p.pagina === `${base}/pagina`));
    assert.equal(a.pedidos.some((p) => p.caminho === "/hls/baixa.m3u8"), false, "só a melhor qualidade é buscada");

    a.lista("/drm/master.m3u8", "pod", 6);
    const drm = await ate(() => { const i = a.ultimo(6)?.itens[0]; return i?.recusa && i; }, "a recusa do DRM");
    assert.match(drm.recusa, /DRM/);
    const antes = a.pedidos.length;
    await assert.rejects(() => a.chamar("baixar", "pod", { aba: 6, id: drm.id }), /DRM/);
    assert.equal(a.pedidos.length, antes);
  } finally { a.fim(); }
});

test("ligar de novo começa do zero: o estado é de cada ativação, não do módulo", async () => {
  const a = app();
  try {
    a.titulos.set("pod:9", "Página");
    a.video("pod", 9);
    await ate(() => a.ultimo(9), "o aviso");
    a.vivo.encerrar();
    const b = app();
    try { assert.deepEqual(await b.chamar("lista", "pod", null), {}); } finally { b.fim(); }
  } finally { a.fim(); }
});
