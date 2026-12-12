/**
 * Baixar mídia, janela: o ⬇ na barra do Navegador. O botão só aparece quando a aba à frente tem vídeo ou áudio; o
 * clique abre a lista, e cada linha baixa para a pasta Downloads, mostra o andamento e, no fim, o arquivo na pasta.
 * O que cada linha diz vem de `visao.ts`; aqui fica só o que mexe na tela.
 *
 * Do app, só `import type` do contrato: o botão, o menu e a conversa com o processo principal chegam em `api`.
 */
import type { MontarRecurso } from "meu-bot/recurso-pagina";
// Na janela o import relativo termina em .js: o arquivo é carregado como módulo ES, e o navegador não adivinha a extensão.
import { CANAL_BAIXAR, CANAL_CANCELAR, CANAL_LISTA, CANAL_MOSTRAR, ehAviso, listaPorAba, type Midia, type Pedido } from "./comum.js";
import { acaoDaMidia, dicaDoBotao, linhaDaMidia, midiaEmCurso, progressoDaMidia, rotuloDoBotao, type AcaoDaMidia } from "./visao.js";

const CANAL_DA_ACAO: Record<AcaoDaMidia, string> = { baixar: CANAL_BAIXAR, cancelar: CANAL_CANCELAR, mostrar: CANAL_MOSTRAR };
const DICA_DA_ACAO: Record<AcaoDaMidia, string> = { baixar: "Baixar para a pasta Downloads", cancelar: "Parar este download", mostrar: "Mostrar o arquivo na pasta" };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (classe !== "") e.className = classe;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

export const montar: MontarRecurso = (api) => {
  /** A mídia de cada aba desta máquina, como o processo principal publicou por último. */
  const porAba = new Map<number, Midia[]>();
  /** As abas de que já chegou aviso: para elas, a leitura inicial (mais velha) não vale. */
  const avisadas = new Set<number>();
  const botao = api.navegador.botao();
  botao.el.classList.add("baixar-midia");

  const atual = (): { aba: number; itens: Midia[] } | null => {
    const aba = api.navegador.abaAtiva();
    return aba === null ? null : { aba, itens: porAba.get(aba) ?? [] };
  };

  function pintarMenu(): void {
    const m = botao.menu, a = atual();
    if (a === null || a.itens.length === 0) { m.replaceChildren(); delete m.dataset["lista"]; return; }
    // O andamento chega várias vezes por segundo: com as mesmas linhas e os mesmos botões, só o texto e a barra mudam.
    // Refazer o menu trocaria o botão debaixo do ponteiro e um clique em "Cancelar" podia se perder.
    const assinatura = `${a.aba}|${a.itens.map((i) => `${i.id}:${i.nome}:${acaoDaMidia(i)?.rotulo ?? "-"}:${progressoDaMidia(i) === null ? 0 : 1}`).join("|")}`;
    const linhas = m.querySelectorAll<HTMLElement>(".baixar-midia-item");
    if (m.dataset["lista"] === assinatura && linhas.length === a.itens.length) {
      a.itens.forEach((i, n) => {
        const det = linhas[n]!.querySelector<HTMLElement>(".baixar-midia-det"), feito = linhas[n]!.querySelector<HTMLElement>(".baixar-midia-barra > span"), pct = progressoDaMidia(i);
        if (det !== null) { det.textContent = linhaDaMidia(i); det.classList.toggle("bad", i.baixa?.estado === "erro"); }
        if (feito !== null && pct !== null) feito.style.width = `${pct}%`;
      });
      return;
    }
    m.replaceChildren();
    m.dataset["lista"] = assinatura;
    m.append(el("p", "hint strong-hint", "Vídeo e áudio desta página"));
    const lista = el("div", "baixar-midia-lista");
    for (const i of a.itens) {
      const linha = el("div", "baixar-midia-item");
      const texto = el("div", "baixar-midia-texto");
      const nome = el("span", "baixar-midia-nome", i.nome); nome.title = i.nome;
      texto.append(nome, el("span", `hint baixar-midia-det${i.baixa?.estado === "erro" ? " bad" : ""}`, linhaDaMidia(i)));
      const pct = progressoDaMidia(i);
      if (pct !== null) { const barra = el("div", "baixar-midia-barra"); const feito = el("span", ""); feito.style.width = `${pct}%`; barra.append(feito); texto.append(barra); }
      linha.append(texto);
      const acao = acaoDaMidia(i);
      if (acao !== null) {
        const b = el("button", acao.acao === "baixar" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small", acao.rotulo);
        b.type = "button"; b.title = DICA_DA_ACAO[acao.acao];
        b.addEventListener("click", () => {
          b.disabled = true;
          const pedido: Pedido = { aba: a.aba, id: i.id };
          void api.invocar(CANAL_DA_ACAO[acao.acao], pedido)
            .catch((e: unknown) => { api.navegador.nota(`Download: ${e instanceof Error ? e.message : String(e)}`); })
            .finally(() => { b.disabled = false; });
        });
        linha.append(b);
      }
      lista.append(linha);
    }
    m.append(lista, el("p", "hint", "Vai para a pasta Downloads deste computador, com o seu login no site. Vídeo protegido por DRM e transmissão ao vivo não são baixados."));
  }

  function pintar(): void {
    const itens = atual()?.itens ?? [];
    botao.el.hidden = itens.length === 0;
    botao.el.textContent = rotuloDoBotao(itens);
    botao.el.classList.toggle("on", itens.some(midiaEmCurso));
    botao.el.title = itens.length === 0 ? "" : dicaDoBotao(itens);
    if (!botao.menuAberto()) return;
    if (itens.length === 0) botao.fecharMenu(); else pintarMenu();
  }

  botao.aoAbrirMenu(pintarMenu);
  api.navegador.aoMudarAba(pintar);
  api.aoEvento((payload) => {
    if (!ehAviso(payload)) return;
    avisadas.add(payload.aba);
    if (payload.itens.length === 0) porAba.delete(payload.aba); else porAba.set(payload.aba, payload.itens);
    pintar();
  });
  // O que já havia antes de esta janela montar o recurso (janela aberta depois, ou recurso já ligado em outra janela):
  // o aviso que chegou nesse meio-tempo é mais novo e ganha.
  void api.invocar(CANAL_LISTA, null).then((r) => {
    for (const [aba, itens] of listaPorAba(r)) if (!avisadas.has(aba)) porAba.set(aba, itens);
    pintar();
  }, (e: unknown) => { api.navegador.nota(`Download: ${e instanceof Error ? e.message : String(e)}`); });
  pintar();

  return { desmontar: () => { porAba.clear(); avisadas.clear(); } };
};
