// tema.js
// Tema claro/escuro. O tema inicial ja foi aplicado por um script inline no
// <head> do index.html (antes do CSS pintar, pra nao piscar branco no escuro);
// este modulo cuida do botao, da troca animada e de seguir o sistema.
//
// Regra: sem escolha salva, segue `prefers-color-scheme` ao vivo. Depois que
// o usuario aperta o botao, a escolha fica no localStorage e vale ate ele
// trocar de novo.

import { reduzMovimento, CURVA } from './motion/index.js';

const CHAVE = 'tema';
const consultaEscuro = window.matchMedia('(prefers-color-scheme: dark)');

// localStorage pode lancar (modo privado, cota, politica do navegador)
function lerEscolha() {
  try {
    const valor = localStorage.getItem(CHAVE);
    return valor === 'claro' || valor === 'escuro' ? valor : null;
  } catch {
    return null;
  }
}

function salvarEscolha(tema) {
  try {
    localStorage.setItem(CHAVE, tema);
  } catch {
    /* sem persistencia: o tema vale so ate recarregar */
  }
}

export const temaAtual = () => (document.documentElement.dataset.tema === 'escuro' ? 'escuro' : 'claro');

let botao = null;

function aplicar(tema) {
  const raiz = document.documentElement;
  raiz.dataset.tema = tema;
  raiz.style.colorScheme = tema === 'escuro' ? 'dark' : 'light';

  // barra do navegador no celular acompanha o fundo
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', getComputedStyle(raiz).getPropertyValue('--cor-navegador').trim() || '#ffffff');

  if (botao) {
    botao.setAttribute('aria-pressed', String(tema === 'escuro'));
    botao.title = tema === 'escuro' ? 'Usar tema claro' : 'Usar tema escuro';
  }
}

// Sem View Transitions (ou com movimento reduzido): troca na hora, com um
// esmaecimento de 150ms das cores. A classe liga a transicao so durante a troca.
function trocarComEsmaecimento(tema) {
  const raiz = document.documentElement;
  raiz.classList.add('tema-trocando');
  aplicar(tema);
  setTimeout(() => raiz.classList.remove('tema-trocando'), 170);
}

function trocar(tema, origem) {
  if (reduzMovimento() || typeof document.startViewTransition !== 'function') {
    trocarComEsmaecimento(tema);
    return;
  }

  // circulo que nasce no botao e cresce ate cobrir a tela
  const r = origem?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : window.innerWidth - 40;
  const y = r ? r.top + r.height / 2 : 40;
  const raio = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

  const transicao = document.startViewTransition(() => aplicar(tema));
  transicao.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${raio}px at ${x}px ${y}px)`] },
        { duration: 460, easing: CURVA.entradaSaida, pseudoElement: '::view-transition-new(root)' }
      );
    })
    .catch(() => {
      /* transicao pulada (aba em segundo plano etc.): o tema ja foi aplicado */
    });
}

export function iniciarTema(botaoTema) {
  botao = botaoTema;
  aplicar(temaAtual()); // sincroniza aria-pressed e theme-color com o script inline

  botao?.addEventListener('click', () => {
    const novo = temaAtual() === 'escuro' ? 'claro' : 'escuro';
    salvarEscolha(novo);
    trocar(novo, botao);
  });

  consultaEscuro.addEventListener('change', (e) => {
    if (lerEscolha() !== null) return; // escolha do usuario vence o sistema
    trocarComEsmaecimento(e.matches ? 'escuro' : 'claro');
  });
}
