/**
 * Textos do botão ⬇ do Navegador e da lista de mídia da página (o que cada linha diz e o que o botão dela faz),
 * a partir do estado que o processo principal manda. Puro, testado em tests/visao.test.mjs.
 */
// Na janela o import relativo termina em .js: o arquivo é carregado como módulo ES, e o navegador não adivinha a extensão.
import type { Midia } from "./comum.js";

export const midiaEmCurso = (m: Midia): boolean => m.baixa?.estado === "baixando" || m.baixa?.estado === "juntando";

/** O botão da barra: a seta, com a contagem a partir de duas mídias. */
export const rotuloDoBotao = (itens: Midia[]): string => (itens.length > 1 ? `⬇ ${itens.length}` : "⬇");

export function dicaDoBotao(itens: Midia[]): string {
  const n = itens.length, emCurso = itens.filter(midiaEmCurso).length;
  const base = n === 1 ? "Esta página carregou 1 vídeo ou áudio" : `Esta página carregou ${n} vídeos ou áudios`;
  return emCurso > 0 ? `${base}; ${emCurso === 1 ? "1 download em andamento" : `${emCurso} downloads em andamento`}. Clique para ver.` : `${base}. Clique para baixar.`;
}

const megas = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0).replace(".", ",")} MB`);

/** A segunda linha de cada mídia: o que ela é, ou em que pé está o download. */
export function linhaDaMidia(m: Midia): string {
  const b = m.baixa;
  if (b === null) return m.recusa === null ? m.detalhe : `${m.detalhe} · ${m.recusa}`;
  if (b.estado === "baixando") return b.fracao !== null ? `baixando… ${Math.floor(b.fracao * 100)}%${b.recebido > 0 ? ` (${megas(b.recebido)})` : ""}` : `baixando… ${megas(b.recebido)}`;
  if (b.estado === "juntando") return "convertendo para .mp4…";
  if (b.estado === "pronto") return `salvo em ${b.arquivo ?? "Downloads"}${b.nota === null ? "" : `. ${b.nota}`}`;
  if (b.estado === "erro") return `não baixou: ${b.erro ?? "erro desconhecido"}`;
  return `cancelado · ${m.detalhe}`;
}

export type AcaoDaMidia = "baixar" | "cancelar" | "mostrar";
/** O botão de cada linha; null = nada a fazer (mídia que o app não baixa). */
export function acaoDaMidia(m: Midia): { acao: AcaoDaMidia; rotulo: string } | null {
  const b = m.baixa;
  if (b === null) return m.recusa === null ? { acao: "baixar", rotulo: "Baixar" } : null;
  if (b.estado === "baixando" || b.estado === "juntando") return { acao: "cancelar", rotulo: "Cancelar" };
  if (b.estado === "pronto") return { acao: "mostrar", rotulo: "Mostrar" };
  return { acao: "baixar", rotulo: "Baixar de novo" };
}

/** Largura da barrinha de progresso (0 a 100); null = sem barrinha (parado, ou tamanho desconhecido). */
export function progressoDaMidia(m: Midia): number | null {
  if (m.baixa?.estado !== "baixando" || m.baixa.fracao === null) return null;
  return Math.max(0, Math.min(100, Math.floor(m.baixa.fracao * 100)));
}
