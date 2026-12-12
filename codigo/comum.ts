/**
 * O que os dois lados do recurso combinam: os nomes dos canais e o formato do que o processo principal manda à janela.
 * Este arquivo é compilado uma vez para cada lado (CommonJS no processo principal, módulo ES na janela), então só tem
 * o que serve aos dois e não importa nada.
 */

/** Canais que a janela chama (`api.invocar`). `lista` não leva nada; os outros levam um `Pedido`. */
export const CANAL_LISTA = "lista";
export const CANAL_BAIXAR = "baixar";
export const CANAL_CANCELAR = "cancelar";
export const CANAL_MOSTRAR = "mostrar";

/** Uma mídia da lista. A janela nunca vê o endereço dela, só o `id`. */
export interface Midia {
  id: string;
  tipo: "arquivo" | "hls";
  /** Nome do arquivo que seria gravado. */
  nome: string;
  /** "MP4 · 18 MB · cdn.site.com" ou "HLS · 1080p · 12 min · cdn.site.com". */
  detalhe: string;
  /** Por que não dá para baixar (DRM, ao vivo); null = dá. */
  recusa: string | null;
  baixa: Baixa | null;
}
export interface Baixa {
  estado: "baixando" | "juntando" | "pronto" | "erro" | "cancelado";
  /** 0 a 1; null = tamanho desconhecido. */
  fracao: number | null;
  recebido: number;
  /** Onde ficou, para mostrar à pessoa (com `~` no lugar da pasta dela). */
  arquivo: string | null;
  nota: string | null;
  erro: string | null;
}

/** O que a janela manda para baixar, cancelar ou mostrar: a aba e o `id` da mídia. */
export interface Pedido { aba: number; id: string }
/** O que o processo principal publica a cada mudança: a lista inteira de uma aba (vazia = a aba não tem mais mídia). */
export interface Aviso { aba: number; itens: Midia[] }

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function ehPedido(v: unknown): v is Pedido {
  return ehObjeto(v) && Number.isInteger(v["aba"]) && typeof v["id"] === "string" && v["id"] !== "";
}
export function ehAviso(v: unknown): v is Aviso {
  return ehObjeto(v) && Number.isInteger(v["aba"]) && Array.isArray(v["itens"]);
}
/** A resposta do canal `lista`: as abas da máquina que têm mídia, pelo id da aba. */
export function listaPorAba(v: unknown): Map<number, Midia[]> {
  const out = new Map<number, Midia[]>();
  if (!ehObjeto(v)) return out;
  for (const [aba, itens] of Object.entries(v)) if (/^\d+$/.test(aba) && Array.isArray(itens)) out.set(Number(aba), itens as Midia[]);
  return out;
}
