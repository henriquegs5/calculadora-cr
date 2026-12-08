// motion/revelar.js
// Revelacao unica ao entrar na tela (opacidade + 14px pra cima, escalonada).
//
// Seguranca: o elemento so comeca escondido porque ESTE codigo adiciona a
// classe .revelar-pendente. Se o JS falhar antes, ou se o navegador nao tiver
// IntersectionObserver, nada fica invisivel.
//
// Re-render: o painel e recriado a cada nota salva. A chave (ex.:
// 'reveal:grafico') e o que persiste: um elemento novo com a mesma chave
// substitui o antigo na observacao, e depois de revelada a chave nunca mais
// esconde nada.

import { primeiraVez, jaAnimado, reduzMovimento, DURACAO, CURVA } from './index.js';

const PASSO_MS = 50;
const DESLOCAMENTO_PX = 14;

const suportado = typeof IntersectionObserver !== 'undefined';

// ---------------------------------------------------------------
// OBSERVACAO POR CHAVE (compartilhada com contar.js)
// ---------------------------------------------------------------

// Cria um "observador por chave": no maximo um elemento observado por chave,
// e elementos que sairam do DOM sao soltos pra nao vazar memoria.
function criarObservadorPorChave(aoEntrar, opcoes) {
  const porChave = new Map(); // chave -> { elemento, callback }
  const chaveDe = new WeakMap(); // elemento -> chave (fora do DOM, sem colidir)
  const observador = suportado
    ? new IntersectionObserver((entradas) => {
        const visiveis = [];
        for (const entrada of entradas) {
          if (!entrada.isIntersecting) continue;
          const chave = chaveDe.get(entrada.target);
          const registro = porChave.get(chave);
          observador.unobserve(entrada.target);
          if (!registro || registro.elemento !== entrada.target) continue;
          porChave.delete(chave);
          if (entrada.target.isConnected) visiveis.push(registro);
        }
        // a ordem do lote vira o escalonamento: quem entrou junto, entra em fila
        visiveis.forEach((registro, ordem) => aoEntrar(registro, ordem));
      }, opcoes)
    : null;

  function soltarDesconectados() {
    for (const [chave, { elemento }] of porChave) {
      if (!elemento.isConnected) {
        observador?.unobserve(elemento);
        porChave.delete(chave);
      }
    }
  }

  return {
    observar(elemento, chave, callback) {
      soltarDesconectados();
      const anterior = porChave.get(chave);
      if (anterior && anterior.elemento !== elemento) observador?.unobserve(anterior.elemento);

      if (!observador) {
        aoEntrar({ elemento, chave, callback }, 0);
        return;
      }
      chaveDe.set(elemento, chave);
      porChave.set(chave, { elemento, chave, callback });
      observador.observe(elemento);
    },
  };
}

// ---------------------------------------------------------------
// REVELAR
// ---------------------------------------------------------------

const revelacoes = criarObservadorPorChave(
  ({ elemento, chave, callback }, ordem) => {
    mostrar(elemento, chave, ordem);
    callback?.(elemento);
  },
  // revela um pouco antes da borda de baixo pra nao "pipocar" no limite
  { rootMargin: '0px 0px -6% 0px', threshold: 0 }
);

function mostrar(elemento, chave, ordem) {
  primeiraVez(chave);
  elemento.classList.remove('revelar-pendente');
  if (typeof elemento.animate !== 'function') return;

  const reduzido = reduzMovimento();
  elemento.animate(
    reduzido
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `translateY(${DESLOCAMENTO_PX}px)` },
          { opacity: 1, transform: 'none' },
        ],
    {
      duration: reduzido ? 150 : DURACAO.lenta,
      delay: reduzido ? 0 : ordem * PASSO_MS,
      easing: CURVA.saida,
      // 'backwards' segura o primeiro quadro durante o atraso; ao terminar a
      // animacao some e o elemento volta ao estilo normal (nada fica preso)
      fill: 'backwards',
    }
  );
}

// Revela `elemento` uma unica vez por sessao, identificado por `chave`.
// `aoRevelar(elemento)` (opcional) roda junto com a revelacao -- ou na hora,
// se a chave ja foi revelada antes ou nao ha IntersectionObserver. Quem chama
// e responsavel por fazer o proprio efeito tocar so uma vez.
export function revelar(elemento, chave, aoRevelar) {
  if (!elemento) return;

  if (jaAnimado(chave) || !suportado) {
    primeiraVez(chave);
    aoRevelar?.(elemento);
    return;
  }

  elemento.classList.add('revelar-pendente');
  revelacoes.observar(elemento, chave, aoRevelar);
}

// ---------------------------------------------------------------
// QUANDO VISIVEL (gatilho generico, sem esconder nada)
// ---------------------------------------------------------------

const gatilhos = criarObservadorPorChave(
  ({ elemento, callback }) => callback(elemento),
  { threshold: 0.4 }
);

// Chama `callback(elemento)` uma vez, quando o elemento aparecer na tela.
// Um elemento novo com a mesma chave substitui o anterior.
export function quandoVisivel(elemento, chave, callback) {
  gatilhos.observar(elemento, chave, callback);
}
