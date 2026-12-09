// motion/contar.js
// Numeros dos KPIs: sobem do zero UMA vez (ao aparecer na tela) e, depois de
// salvar uma nota, vao do valor anterior ao novo. Valor que nao mudou nao anima.
//
// O texto final e sempre o que render.js escreveu: a animacao so mexe no texto
// durante o trajeto e devolve o original no fim, pra nunca divergir da
// formatacao oficial.

import { aCadaQuadro, trocarValor, jaAnimado, primeiraVez, reduzMovimento } from './index.js';
import { quandoVisivel } from './revelar.js';
import { paraTexto } from '../formato.js';

const DURACAO_ENTRADA = 700;
const DURACAO_TROCA = 420;

const FORMATOS = {
  inteiro: (v) => String(Math.round(v)),
  // mesmo sinal tipografico do painel: "−" (menos de verdade), "+" e virgula
  variacao: (v) => {
    const arredondado = Math.round(v * 100) / 100;
    const sinal = arredondado > 0 ? '+' : arredondado < 0 ? '−' : '';
    return `${sinal}${paraTexto(Math.abs(arredondado), 2)}`;
  },
};

const suave = (t) => 1 - Math.pow(1 - t, 3); // ease-out cubico

function interpolar(elemento, de, para, duracao, formatar) {
  const final = elemento.textContent;
  let inicio = null;

  aCadaQuadro((_dt, agora) => {
    // painel recriado no meio do trajeto: o no antigo sumiu, para aqui
    if (!elemento.isConnected) return false;
    if (inicio === null) inicio = agora;

    const t = Math.min(1, (agora - inicio) / duracao);
    if (t >= 1) {
      elemento.textContent = final;
      return false;
    }
    elemento.textContent = formatar(de + (para - de) * suave(t));
    return true;
  });
}

function contar(elemento) {
  const chave = `count:${elemento.dataset.contar}`;
  const valor = Number(elemento.dataset.valor);
  const formatar = FORMATOS[elemento.dataset.formato] ?? FORMATOS.inteiro;
  const anterior = trocarValor(chave, valor);

  // movimento reduzido: o numero ja esta certo na tela, nada a fazer
  if (reduzMovimento()) {
    primeiraVez(chave);
    return;
  }

  if (!jaAnimado(chave)) {
    quandoVisivel(elemento, chave, (alvo) => {
      if (primeiraVez(chave)) interpolar(alvo, 0, Number(alvo.dataset.valor), DURACAO_ENTRADA, formatar);
    });
    return;
  }

  if (anterior !== undefined && anterior !== valor) {
    interpolar(elemento, anterior, valor, DURACAO_TROCA, formatar);
  }
}

// Procura [data-contar] dentro de `raiz` (o painel recem-montado).
export function animarContadores(raiz) {
  for (const elemento of raiz.querySelectorAll('[data-contar]')) contar(elemento);
}
