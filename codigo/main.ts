/**
 * Baixar mídia, processo principal. O recurso acompanha as respostas de vídeo, áudio e XHR das abas do Navegador
 * (`api.navegador.aoResponder`, só leitura), guarda por aba o que `midia-core` reconhece e publica a lista para as
 * janelas da máquina. O download sai pela sessão da aba (`api.navegador.buscar`: os cookies dela e o Referer da
 * página), então vale o que a pessoa já consegue assistir: nada de DRM, nada ao vivo.
 *
 * Transmissão HLS sai em .ts (ou em vídeo e áudio separados, quando o site entrega assim). Com o ffmpeg instalado no
 * computador, o recurso junta e converte para .mp4 sem recodificar; sem ele, fica o que veio e a nota na lista diz o
 * que fazer.
 *
 * Do app, só `import type` do contrato: tudo o que este arquivo usa chega em `api`. O estado mora dentro do `ativar`,
 * porque desligar e ligar o recurso chama a mesma função de novo, no mesmo módulo já carregado.
 */
import type { AtivarRecurso, RespostaDaAba } from "meu-bot/recurso-main";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CANAL_BAIXAR, CANAL_CANCELAR, CANAL_LISTA, CANAL_MOSTRAR, ehPedido, type Aviso, type Baixa, type Midia, type Pedido } from "./comum";
import { bytesLegiveis, classificar, detalheHls, nomeDoArquivo, nomeLivre, type MidiaVista } from "./midia-core";
import { ErroMidia, baixarArquivo, baixarHls, resumirHls, type Buscar, type ResumoHls } from "./baixar-core";

interface Item {
  id: string;
  vista: MidiaVista;
  /** A página que pediu a mídia, para o download se apresentar igual. */
  pagina: string | null;
  /** Lista HLS já lida (qualidade, duração, recusa); null = ainda não, ou não deu para ler. */
  resumo: ResumoHls | null;
  baixa: Baixa | null;
  cancelar: AbortController | null;
  /** Caminho do arquivo pronto, para "Mostrar". */
  caminho: string | null;
  /**
   * Nome com que o download começou (sem extensão no HLS). Até lá o nome acompanha o título da aba, que pode chegar
   * depois da mídia; depois fica o do arquivo, mesmo que a aba vá para outra página.
   */
  nome: string | null;
}
interface Aba { maquina: string; id: number; itens: Map<string, Item>; /** Listas que uma mestre já lida aponta: não viram item. */ filhas: Set<string>; aviso: ReturnType<typeof setTimeout> | null }

/** Página que troca de vídeo sem navegar acumula: acima disto, sai o item mais antigo que ninguém baixou. */
const MAX_ITENS = 24;
const MAX_BAIXANDO = 2;

const idDe = (chave: string): string => createHash("sha1").update(chave).digest("hex").slice(0, 12);
const hostDe = (url: string): string => { try { return new URL(url).hostname; } catch { return ""; } };
const emCasa = (p: string): string => { const h = os.homedir(); return p.startsWith(h + path.sep) ? `~${p.slice(h.length)}` : p; };
const motivo = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const emCurso = (i: Item): boolean => i.baixa?.estado === "baixando" || i.baixa?.estado === "juntando";

/** O nome da linha e do arquivo: o do download que já começou, ou o que o título da aba dá agora. */
const nomeDe = (i: Item, titulo: string): string =>
  i.nome ?? (i.vista.tipo === "hls" ? nomeDoArquivo(titulo, i.vista.url, "mp4").replace(/\.mp4$/, "") : nomeDoArquivo(titulo, i.vista.url, i.vista.ext));

function paraJanela(i: Item, titulo: string): Midia {
  const origem = hostDe(i.vista.url);
  if (i.vista.tipo === "hls") {
    const detalhe = [detalheHls(i.resumo?.altura ?? null, i.resumo?.segundos ?? null), origem].filter((x) => x !== "").join(" · ");
    return { id: i.id, tipo: "hls", nome: nomeDe(i, titulo), detalhe, recusa: i.resumo?.recusa ?? null, baixa: i.baixa };
  }
  const detalhe = [i.vista.ext.toUpperCase(), i.vista.bytes === null ? null : bytesLegiveis(i.vista.bytes), origem].filter((x) => x !== null && x !== "").join(" · ");
  return { id: i.id, tipo: "arquivo", nome: nomeDe(i, titulo), detalhe, recusa: null, baixa: i.baixa };
}

/* ---------- ffmpeg (opcional): juntar vídeo e áudio e converter .ts para .mp4, sem recodificar ---------- */

function acharFfmpeg(): string | null {
  const pastas = ["/opt/homebrew/bin", "/usr/local/bin", ...(process.env["PATH"] ?? "").split(path.delimiter)];
  const nome = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  for (const p of pastas) {
    if (p === "") continue;
    const f = path.join(p, nome);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch { /* não está aqui */ }
  }
  return null;
}

/**
 * O formato de entrada vai declarado (`-f`), nunca adivinhado pelo conteúdo: um "pedaço" que na verdade fosse uma
 * lista de reprodução faria o ffmpeg abrir os endereços e arquivos que ela citasse.
 */
const FORMATO_FFMPEG: Record<string, string> = { ".ts": "mpegts", ".mp4": "mov", ".m4a": "mov", ".aac": "aac", ".mp3": "mp3" };

function ffmpeg(bin: string, entradas: string[], saida: string, sinal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-n"];
    for (const e of entradas) {
      const f = FORMATO_FFMPEG[path.extname(e).toLowerCase()];
      if (f === undefined) { reject(new Error(`formato sem conversão: ${path.extname(e)}`)); return; }
      args.push("-f", f, "-i", e);
    }
    args.push("-c", "copy", "-movflags", "+faststart", "-f", "mp4", saida);
    const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let erro = "";
    p.stderr.on("data", (c: Buffer) => { erro = (erro + c.toString("utf8")).slice(-600); });
    const matar = (): void => { p.kill("SIGKILL"); };
    sinal.addEventListener("abort", matar, { once: true });
    p.on("error", (e) => { sinal.removeEventListener("abort", matar); reject(e); });
    p.on("close", (codigo) => { sinal.removeEventListener("abort", matar); if (codigo === 0) resolve(); else reject(new Error(erro.trim().split("\n").pop() ?? `ffmpeg saiu com ${codigo}`)); });
  });
}

export const ativar: AtivarRecurso = (api) => {
  /** Por id da aba (único no app inteiro); a máquina de cada uma fica guardada para conferir quem pede. */
  const abas = new Map<number, Aba>();

  /** Busca pela sessão do Navegador da máquina, em nome da página que pediu a mídia. */
  const buscarDe = (maquina: string, pagina: string | null): Buscar => (url, opc = {}) => api.navegador.buscar(maquina, url, { ...opc, pagina });

  function abaDe(maquina: string, id: number): Aba {
    let a = abas.get(id);
    if (a === undefined) { a = { maquina, id, itens: new Map(), filhas: new Set(), aviso: null }; abas.set(id, a); }
    return a;
  }

  function listaDaAba(aba: Aba): Midia[] {
    const titulo = api.navegador.aba(aba.maquina, aba.id)?.titulo ?? "";
    return [...aba.itens.values()].map((i) => paraJanela(i, titulo));
  }

  /** Avisa a janela logo, mas junta as mudanças de um instante (uma página carrega várias respostas de uma vez). */
  function avisar(aba: Aba, emMs = 200): void {
    if (aba.aviso !== null) return;
    aba.aviso = setTimeout(() => {
      aba.aviso = null;
      if (abas.get(aba.id) !== aba) return;
      const aviso: Aviso = { aba: aba.id, itens: listaDaAba(aba) };
      api.publicar(aba.maquina, aviso);
    }, emMs);
  }

  /** Lê a lista HLS em segundo plano: a qualidade e a duração para a linha, a recusa (DRM, ao vivo) e as listas filhas. */
  function resumir(aba: Aba, item: Item): void {
    void resumirHls(buscarDe(aba.maquina, item.pagina), item.vista.url, AbortSignal.timeout(20_000)).then((r) => {
      if (abas.get(aba.id) !== aba || aba.itens.get(item.id) !== item) return;
      item.resumo = r;
      for (const f of r.filhas) {
        const chave = f.split("#")[0]!;
        aba.filhas.add(chave);
        const filha = aba.itens.get(idDe(chave));
        if (filha !== undefined && filha.baixa === null) aba.itens.delete(filha.id); // a qualidade que o player escolheu já tinha aparecido
      }
      avisar(aba);
    }).catch((e: unknown) => { api.log(`${aba.maquina}: não li a lista HLS de ${hostDe(item.vista.url)}: ${motivo(e)}`); });
  }

  function visto(r: RespostaDaAba): void {
    const m = classificar({ url: r.url, status: r.status, recurso: r.tipo, cabecalhos: r.cabecalhos });
    if (m === null) return;
    const aba = abaDe(r.maquina, r.aba);
    if (aba.filhas.has(m.chave)) return;
    const id = idDe(m.chave);
    const ja = aba.itens.get(id);
    if (ja !== undefined) {
      if (ja.vista.bytes === null && m.bytes !== null) { ja.vista = { ...ja.vista, bytes: m.bytes }; avisar(aba); }
      return;
    }
    if (aba.itens.size >= MAX_ITENS) {
      const velho = [...aba.itens.values()].find((i) => i.baixa === null);
      if (velho === undefined) return;
      aba.itens.delete(velho.id);
    }
    const item: Item = { id, vista: m, pagina: r.pagina, resumo: null, baixa: null, cancelar: null, caminho: null, nome: null };
    aba.itens.set(id, item);
    if (m.tipo === "hls") resumir(aba, item);
    avisar(aba);
  }

  /** A aba foi para outra página: some o que era da anterior; o que está baixando (ou já baixou) fica na lista. */
  function navegou(id: number): void {
    const aba = abas.get(id); if (aba === undefined) return;
    aba.filhas.clear();
    for (const i of [...aba.itens.values()]) if (i.baixa === null) aba.itens.delete(i.id);
    avisar(aba, 0);
  }

  /** A aba fechou: o download dela para (sem a aba não há onde acompanhar) e a lista some. */
  function fechou(id: number): void {
    const aba = abas.get(id); if (aba === undefined) return;
    for (const i of aba.itens.values()) i.cancelar?.abort();
    if (aba.aviso !== null) clearTimeout(aba.aviso);
    abas.delete(id);
  }

  /** A mídia que a janela pediu. A aba tem de ser da máquina de quem chamou: uma janela não mexe nas abas de outra. */
  function itemDe(maquina: string, pedido: unknown): { aba: Aba; item: Item } {
    if (!ehPedido(pedido)) throw new Error("pedido inválido");
    const p: Pedido = pedido;
    const aba = abas.get(p.aba);
    const item = aba !== undefined && aba.maquina === maquina ? aba.itens.get(p.id) : undefined;
    if (aba === undefined || item === undefined) throw new Error("essa mídia não está mais na lista (a página mudou?)");
    return { aba, item };
  }

  /** Começa o download; o andamento chega pela lista publicada. Recusa com o motivo o que não dá para baixar. */
  function baixar(maquina: string, pedido: unknown): void {
    const { aba, item } = itemDe(maquina, pedido);
    if (item.resumo?.recusa != null) throw new Error(item.resumo.recusa);
    if (emCurso(item)) return;
    let andando = 0;
    for (const a of abas.values()) if (a.maquina === maquina) for (const i of a.itens.values()) if (emCurso(i)) andando++;
    if (andando >= MAX_BAIXANDO) throw new Error(`já há ${MAX_BAIXANDO} downloads em andamento; espere um terminar`);

    const pasta = api.pastaDownloads;
    fs.mkdirSync(pasta, { recursive: true });
    const existe = (n: string): boolean => fs.existsSync(path.join(pasta, n)) || fs.existsSync(path.join(pasta, `${n}.parcial`));
    const nome = nomeDe(item, api.navegador.aba(maquina, aba.id)?.titulo ?? "");
    const ctrl = new AbortController();
    item.cancelar = ctrl; item.caminho = null; item.nome = nome;
    item.baixa = { estado: "baixando", fracao: item.vista.tipo === "hls" || item.vista.bytes !== null ? 0 : null, recebido: 0, arquivo: null, nota: null, erro: null };
    avisar(aba, 0);
    let ultimo = 0;
    const aoProgresso = (p: { recebido: number; fracao: number | null }): void => {
      if (item.baixa === null) return;
      item.baixa = { ...item.baixa, recebido: p.recebido, fracao: p.fracao };
      const agora = Date.now();
      if (agora - ultimo >= 400) { ultimo = agora; avisar(aba, 0); }
    };
    const buscar = buscarDe(maquina, item.pagina);
    const pronto = (caminho: string, recebido: number, nota: string | null): void => {
      item.caminho = caminho;
      item.baixa = { estado: "pronto", fracao: 1, recebido, arquivo: emCasa(caminho), nota, erro: null };
      api.log(`${maquina}: salvo ${emCasa(caminho)} (${bytesLegiveis(recebido)})`);
    };

    void (async () => {
      try {
        if (item.vista.tipo === "arquivo") {
          const alvo = path.join(pasta, nomeLivre(nome, existe));
          const r = await baixarArquivo(buscar, item.vista.url, alvo, { sinal: ctrl.signal, aoProgresso });
          pronto(alvo, r.bytes, null);
          return;
        }
        const livre = (ext: string, sufixo = ""): string => path.join(pasta, nomeLivre(`${nome}${sufixo}.${ext}`, existe));
        const r = await baixarHls(buscar, item.vista.url, livre, { sinal: ctrl.signal, aoProgresso });
        const partes = r.audio === null ? [r.arquivo] : [r.arquivo, r.audio];
        const jaMp4 = r.audio === null && path.extname(r.arquivo) === ".mp4";
        const bin = jaMp4 ? null : acharFfmpeg();
        if (jaMp4) { pronto(r.arquivo, r.bytes, null); return; }
        if (bin === null) {
          pronto(r.arquivo, r.bytes, r.audio === null
            ? "Arquivo .ts: abre no VLC ou no IINA. Com o ffmpeg instalado neste computador, o app converte para .mp4."
            : `O site entrega o vídeo e o áudio separados: ficaram dois arquivos (o áudio em ${path.basename(r.audio)}). Com o ffmpeg instalado neste computador, o app junta os dois.`);
          return;
        }
        if (item.baixa !== null) { item.baixa = { ...item.baixa, estado: "juntando", fracao: null }; avisar(aba, 0); }
        const saida = livre("mp4");
        try {
          await ffmpeg(bin, partes, saida, ctrl.signal);
          for (const p of partes) { try { fs.unlinkSync(p); } catch { /* já saiu */ } }
          pronto(saida, r.bytes, null);
        } catch (e) {
          try { fs.unlinkSync(saida); } catch { /* o ffmpeg nem criou */ }
          if (ctrl.signal.aborted) { for (const p of partes) { try { fs.unlinkSync(p); } catch { /* já saiu */ } } throw new ErroMidia("cancelado", "download cancelado"); }
          api.log(`${maquina}: o ffmpeg não converteu ${path.basename(r.arquivo)}: ${motivo(e)}`);
          pronto(r.arquivo, r.bytes, r.audio === null ? "Não consegui converter para .mp4; ficou o arquivo .ts (abre no VLC ou no IINA)." : `Não consegui juntar o vídeo e o áudio; ficaram dois arquivos (o áudio em ${path.basename(r.audio)}).`);
        }
      } catch (e) {
        const erro = e instanceof ErroMidia ? e : new ErroMidia("rede", motivo(e));
        item.baixa = { estado: erro.codigo === "cancelado" ? "cancelado" : "erro", fracao: null, recebido: item.baixa?.recebido ?? 0, arquivo: null, nota: null, erro: erro.codigo === "cancelado" ? null : erro.message };
        if (erro.codigo !== "cancelado") api.log(`${maquina}: download de ${hostDe(item.vista.url)} falhou: ${erro.message}`);
      } finally {
        item.cancelar = null;
        if (abas.get(aba.id) === aba) avisar(aba, 0);
      }
    })();
  }

  // "media" é o que um <video>/<audio> pede; "xhr" é por onde os players buscam a lista .m3u8.
  api.navegador.aoResponder(["media", "xhr"], visto);
  api.navegador.aoNavegar((a) => { navegou(a.aba); });
  api.navegador.aoFechar((a) => { fechou(a.aba); });

  api.canal(CANAL_LISTA, async (ctx) => {
    const out: Record<number, Midia[]> = {};
    for (const aba of abas.values()) if (aba.maquina === ctx.maquina && aba.itens.size > 0) out[aba.id] = listaDaAba(aba);
    return out;
  });
  api.canal(CANAL_BAIXAR, async (ctx, pedido) => { baixar(ctx.maquina, pedido); return null; });
  api.canal(CANAL_CANCELAR, async (ctx, pedido) => { itemDe(ctx.maquina, pedido).item.cancelar?.abort(); return null; });
  // Mostra o arquivo que este download gravou (só ele: o caminho nunca vem da janela).
  api.canal(CANAL_MOSTRAR, async (ctx, pedido) => {
    const { item } = itemDe(ctx.maquina, pedido);
    if (item.caminho === null || !fs.existsSync(item.caminho)) throw new Error("o arquivo não está mais na pasta Downloads");
    api.mostrarArquivo(item.caminho);
    return null;
  });

  return {
    // Desligado (ou o app saindo): os downloads em curso param, os avisos pendentes somem e a lista zera.
    encerrar: () => {
      for (const aba of abas.values()) {
        for (const i of aba.itens.values()) i.cancelar?.abort();
        if (aba.aviso !== null) clearTimeout(aba.aviso);
      }
      abas.clear();
    },
  };
};
