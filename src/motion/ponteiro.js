// motion/ponteiro.js
// Efeitos que seguem o mouse: imã, tilt 3D e realce radial. E o "aperto"
// com mola dos elementos-brinquedo (anel de CR e logo), que vale tambem no toque.
//
// Arquitetura (importa por causa do re-render):
//   - tilt, realce e aperto usam DELEGACAO num container estavel (#app). Os
//     cartoes sao recriados a cada nota salva; listener neles vazaria ou
//     morreria. Quem participa e marcado no HTML: [data-tilt], [data-realce],
//     [data-pressionar].
//   - o imã fica em elementos estaticos do index.html, que nunca sao recriados.
//   - pointermove so guarda coordenadas; leitura de layout e escrita de estilo
//     acontecem no laco de quadros compartilhado (motion/index.js).
//   - tilt/realce/imã ligam e desligam AO VIVO quando muda a preferencia
//     (reduzir movimento, ou troca pra toque). O aperto fica sempre ligado,
//     porque no toque ele e a unica resposta; com movimento reduzido ele vira
//     so um pulso de brilho, sem transform.
//
// Tilt e imã nunca no mesmo elemento: o imã fica so no botao "Adicionar
// materia", o tilt nos KPIs, no anel e no logo.
//
// Perfis de tilt (valor de data-tilt):
//   ""          KPIs: 12°, sobe 2%, segue com lerp (sem sobra)
//   "brinquedo" anel: 18°, sobe 8%, volta com mola (passa um pouco e assenta)
//   "logo"      logo (imagem): 12°, sobe 6%, volta com mola

import {
  aCadaQuadro,
  aoMudarPreferencias,
  efeitosDePonteiro,
  reduzMovimento,
  lerpSuave,
  limitar,
  ligarWillChange,
  desligarWillChange,
} from './index.js';

const PERFIS = {
  '': { graus: 12, escala: 1.02, mola: false, aperto: null },
  brinquedo: { graus: 18, escala: 1.08, mola: true, aperto: 0.92 },
  logo: { graus: 12, escala: 1.06, mola: true, aperto: 0.95 },
};
const perfilDe = (elemento) => PERFIS[elemento.dataset.tilt ?? ''] ?? PERFIS[''];

const PERSPECTIVA_PX = 800;
const IMA_MAX_PX = 6;
const IMA_FORCA = 0.3;   // fracao do deslocamento do ponteiro ate o centro
const SEGUIR = 0.18;     // quanto o valor anda em direcao ao alvo por quadro (60fps)
const REPOUSO = 0.02;    // abaixo disso considera parado e limpa o estilo

// Molas (unidades por segundo). Rotacao: amortecimento ~0,55, sobra de ~12%.
// Escala: ~0,31, duas sobras pequenas e assenta em ~650ms (teto de 700ms).
const MOLA_ROT = { k: 200, c: 15.5 };
const MOLA_ESC = { k: 380, c: 12 };
const SUBPASSO = 1 / 240; // integracao estavel mesmo com quadro de 64ms
const APERTO_MIN_MS = 90; // um toque rapido ainda mostra o amasso

const ponteiro = { x: 0, y: 0 };

// geometria cacheada: ler o retangulo a cada quadro de um elemento inclinado
// realimentaria o proprio tilt. Invalida em scroll/resize.
const retangulos = new Map();
const retanguloDe = (elemento) => {
  let r = retangulos.get(elemento);
  if (!r) {
    r = elemento.getBoundingClientRect();
    retangulos.set(elemento, r);
  }
  return r;
};
const invalidarRetangulos = () => retangulos.clear();

// ---------------------------------------------------------------
// ESTADO DOS EFEITOS
// ---------------------------------------------------------------

// elemento -> { x, vx, y, vy, s, vs, alvoX, alvoY, perfil, apertado }
const tilts = new Map();
let tiltAtivo = null;

let realceAtivo = null;
let realceSujo = false;

const imas = new Map(); // elemento -> { x, y, alvoX, alvoY }

let pararQuadro = null;

function acordar() {
  if (!pararQuadro) pararQuadro = aCadaQuadro(quadro);
}

function estadoDe(elemento) {
  let estado = tilts.get(elemento);
  if (!estado) {
    estado = {
      x: 0, vx: 0, y: 0, vy: 0, s: 1, vs: 0,
      alvoX: 0, alvoY: 0,
      perfil: perfilDe(elemento),
      apertado: false,
    };
    tilts.set(elemento, estado);
  }
  return estado;
}

function passoMola(valor, velocidade, alvo, { k, c }, dt) {
  let v = velocidade;
  let x = valor;
  for (let resto = dt; resto > 0; resto -= SUBPASSO) {
    const h = Math.min(SUBPASSO, resto);
    v += (-k * (x - alvo) - c * v) * h;
    x += v * h;
  }
  return [x, v];
}

function quadro(dt) {
  let trabalho = false;

  // --- alvo do tilt (so o elemento sob o mouse)
  if (tiltAtivo && tiltAtivo.isConnected) {
    const r = retanguloDe(tiltAtivo);
    const estado = estadoDe(tiltAtivo);
    const px = limitar((ponteiro.x - r.left) / r.width, 0, 1) - 0.5;
    const py = limitar((ponteiro.y - r.top) / r.height, 0, 1) - 0.5;
    // ponteiro a direita inclina a borda direita pra longe (rotateY positivo)
    estado.alvoY = px * 2 * estado.perfil.graus;
    estado.alvoX = -py * 2 * estado.perfil.graus;
  }

  for (const [elemento, estado] of tilts) {
    if (!elemento.isConnected) {
      tilts.delete(elemento);
      continue;
    }
    const { perfil } = estado;
    const alvoEscala = estado.apertado
      ? perfil.aperto
      : elemento === tiltAtivo ? perfil.escala : 1;

    if (perfil.mola) {
      const seg = dt / 1000;
      [estado.x, estado.vx] = passoMola(estado.x, estado.vx, estado.alvoX, MOLA_ROT, seg);
      [estado.y, estado.vy] = passoMola(estado.y, estado.vy, estado.alvoY, MOLA_ROT, seg);
      [estado.s, estado.vs] = passoMola(estado.s, estado.vs, alvoEscala, MOLA_ESC, seg);
    } else {
      estado.x = lerpSuave(estado.x, estado.alvoX, SEGUIR, dt);
      estado.y = lerpSuave(estado.y, estado.alvoY, SEGUIR, dt);
      estado.s = lerpSuave(estado.s, alvoEscala, SEGUIR, dt);
    }

    const quieto =
      Math.abs(estado.vx) < 0.05 && Math.abs(estado.vy) < 0.05 && Math.abs(estado.vs) < 0.002;
    const convergiu =
      quieto &&
      Math.abs(estado.x - estado.alvoX) < REPOUSO &&
      Math.abs(estado.y - estado.alvoY) < REPOUSO &&
      Math.abs(estado.s - alvoEscala) < 0.001;

    const parado =
      convergiu && elemento !== tiltAtivo && !estado.apertado &&
      Math.abs(estado.x) < REPOUSO && Math.abs(estado.y) < REPOUSO && Math.abs(estado.s - 1) < 0.001;

    if (parado) {
      elemento.style.transform = '';
      desligarWillChange(elemento);
      tilts.delete(elemento);
      continue;
    }

    elemento.style.transform =
      `perspective(${PERSPECTIVA_PX}px) rotateX(${estado.x.toFixed(2)}deg) ` +
      `rotateY(${estado.y.toFixed(2)}deg) scale(${estado.s.toFixed(4)})`;

    // mouse parado em cima: chegou no alvo, o laco pode dormir ate o proximo movimento
    if (!convergiu) trabalho = true;
  }

  // --- realce radial
  if (realceAtivo && realceAtivo.isConnected && realceSujo) {
    const r = retanguloDe(realceAtivo);
    realceAtivo.style.setProperty('--mx', `${(ponteiro.x - r.left).toFixed(1)}px`);
    realceAtivo.style.setProperty('--my', `${(ponteiro.y - r.top).toFixed(1)}px`);
    realceSujo = false;
  }

  // --- imã
  for (const [elemento, estado] of imas) {
    estado.x = lerpSuave(estado.x, estado.alvoX, SEGUIR, dt);
    estado.y = lerpSuave(estado.y, estado.alvoY, SEGUIR, dt);

    const emRepouso =
      estado.alvoX === 0 && estado.alvoY === 0 &&
      Math.abs(estado.x) < REPOUSO && Math.abs(estado.y) < REPOUSO;

    if (emRepouso) {
      if (estado.x !== 0 || estado.y !== 0) {
        estado.x = 0;
        estado.y = 0;
        // `translate` (e nao `transform`): compoe com o scale do :active
        elemento.style.translate = '';
        desligarWillChange(elemento);
      }
      continue;
    }

    elemento.style.translate = `${estado.x.toFixed(2)}px ${estado.y.toFixed(2)}px`;
    const convergiu =
      Math.abs(estado.x - estado.alvoX) < REPOUSO && Math.abs(estado.y - estado.alvoY) < REPOUSO;
    if (!convergiu) trabalho = true;
  }

  if (!trabalho) pararQuadro = null;
  return trabalho;
}

// ---------------------------------------------------------------
// TROCA DE ALVO (tilt e realce)
// ---------------------------------------------------------------

function trocarTilt(elemento) {
  if (elemento === tiltAtivo) return;
  // o anterior nao para na hora: o alvo vira zero e o laco devolve suave
  if (tiltAtivo && tilts.has(tiltAtivo)) {
    const anterior = tilts.get(tiltAtivo);
    anterior.alvoX = 0;
    anterior.alvoY = 0;
  }
  tiltAtivo = elemento;
  if (elemento) {
    retangulos.delete(elemento);
    estadoDe(elemento);
    ligarWillChange(elemento);
  }
}

function trocarRealce(elemento) {
  if (elemento === realceAtivo) return;
  realceAtivo?.classList.remove('realce-ativo');
  realceAtivo = elemento;
  if (elemento) {
    retangulos.delete(elemento);
    realceSujo = true;
    elemento.classList.add('realce-ativo');
  }
}

// ---------------------------------------------------------------
// APERTO (mouse e toque): amassa, solta com mola
// ---------------------------------------------------------------

let apertoAtual = null; // { elemento, inicio }

function pulsar(elemento) {
  // brilho do arco pulsa uma vez (so opacidade)
  elemento.querySelector('[data-brilho]')?.animate(
    [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }],
    { duration: reduzMovimento() ? 300 : 460, easing: 'ease-out' }
  );
}

function tremer(elemento) {
  // o numero da um tremidinho de 1-2px (nao refaz a contagem)
  elemento.querySelector('[data-tremer]')?.animate(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-1.5px)' },
      { transform: 'translateX(1.5px)' },
      { transform: 'translateX(-1px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 280, easing: 'ease-out' }
  );
}

function aoApertar(evento) {
  if (evento.button !== undefined && evento.button !== 0) return;
  const alvo = evento.target instanceof Element ? evento.target : null;
  const elemento = alvo?.closest('[data-pressionar]');
  if (!elemento) return;

  pulsar(elemento);
  // movimento reduzido: nada de transform, so o brilho
  if (reduzMovimento()) return;

  tremer(elemento);
  const estado = estadoDe(elemento);
  if (!estado.perfil.aperto) return;
  estado.apertado = true;
  apertoAtual = { elemento, inicio: performance.now() };
  ligarWillChange(elemento);
  acordar();
}

function aoSoltar() {
  if (!apertoAtual) return;
  const { elemento, inicio } = apertoAtual;
  apertoAtual = null;
  const soltar = () => {
    const estado = tilts.get(elemento);
    if (!estado) return;
    estado.apertado = false;
    acordar();
  };
  const segurou = performance.now() - inicio;
  if (segurou >= APERTO_MIN_MS) soltar();
  else setTimeout(soltar, APERTO_MIN_MS - segurou);
}

// ---------------------------------------------------------------
// LISTENERS
// ---------------------------------------------------------------

function aoMoverNaRaiz(evento) {
  if (evento.pointerType !== 'mouse') return;
  ponteiro.x = evento.clientX;
  ponteiro.y = evento.clientY;

  const alvo = evento.target instanceof Element ? evento.target : null;
  trocarTilt(alvo?.closest('[data-tilt]') ?? null);
  trocarRealce(alvo?.closest('[data-realce]') ?? null);
  realceSujo = true;
  acordar();
}

function aoSairDaRaiz() {
  trocarTilt(null);
  trocarRealce(null);
  acordar();
}

function aoMoverNoIma(evento) {
  if (evento.pointerType !== 'mouse') return;
  const elemento = evento.currentTarget;
  const estado = imas.get(elemento);
  const r = retanguloDe(elemento);

  const dx = evento.clientX - (r.left + r.width / 2);
  const dy = evento.clientY - (r.top + r.height / 2);
  estado.alvoX = limitar(dx * IMA_FORCA, -IMA_MAX_PX, IMA_MAX_PX);
  estado.alvoY = limitar(dy * IMA_FORCA, -IMA_MAX_PX, IMA_MAX_PX);

  ligarWillChange(elemento, 'translate');
  acordar();
}

function aoSairDoIma(evento) {
  const estado = imas.get(evento.currentTarget);
  estado.alvoX = 0;
  estado.alvoY = 0;
  acordar();
}

const PASSIVO = { passive: true };

let raiz = null;
let ligado = false;

function ligar() {
  if (ligado || !raiz) return;
  ligado = true;

  raiz.addEventListener('pointermove', aoMoverNaRaiz, PASSIVO);
  raiz.addEventListener('pointerleave', aoSairDaRaiz, PASSIVO);
  for (const elemento of imas.keys()) {
    elemento.addEventListener('pointermove', aoMoverNoIma, PASSIVO);
    elemento.addEventListener('pointerleave', aoSairDoIma, PASSIVO);
  }
  window.addEventListener('scroll', invalidarRetangulos, PASSIVO);
  window.addEventListener('resize', invalidarRetangulos, PASSIVO);
}

// Desliga na hora: sem retorno suave, porque o usuario acabou de pedir
// menos movimento (ou trocou pra toque).
function desligar() {
  if (!ligado) return;
  ligado = false;

  raiz.removeEventListener('pointermove', aoMoverNaRaiz, PASSIVO);
  raiz.removeEventListener('pointerleave', aoSairDaRaiz, PASSIVO);
  for (const elemento of imas.keys()) {
    elemento.removeEventListener('pointermove', aoMoverNoIma, PASSIVO);
    elemento.removeEventListener('pointerleave', aoSairDoIma, PASSIVO);
  }
  window.removeEventListener('scroll', invalidarRetangulos, PASSIVO);
  window.removeEventListener('resize', invalidarRetangulos, PASSIVO);

  for (const elemento of tilts.keys()) {
    elemento.style.transform = '';
    desligarWillChange(elemento);
  }
  tilts.clear();
  tiltAtivo = null;
  apertoAtual = null;

  realceAtivo?.classList.remove('realce-ativo');
  realceAtivo = null;

  for (const [elemento, estado] of imas) {
    Object.assign(estado, { x: 0, y: 0, alvoX: 0, alvoY: 0 });
    elemento.style.translate = '';
    desligarWillChange(elemento);
  }

  pararQuadro?.();
  pararQuadro = null;
  invalidarRetangulos();
}

const sincronizar = () => (efeitosDePonteiro() ? ligar() : desligar());

// Chamado uma vez, na inicializacao. `raizApp` e o container estavel da
// delegacao; `elementosIma` sao os alvos do imã (estaticos no index.html).
export function iniciarPonteiro({ raizApp, elementosIma = [] }) {
  raiz = raizApp;
  for (const elemento of elementosIma) {
    if (elemento) imas.set(elemento, { x: 0, y: 0, alvoX: 0, alvoY: 0 });
  }

  // aperto: sempre ligado (mouse e toque); com movimento reduzido so brilha
  raiz.addEventListener('pointerdown', aoApertar, PASSIVO);
  window.addEventListener('pointerup', aoSoltar, PASSIVO);
  window.addEventListener('pointercancel', aoSoltar, PASSIVO);

  sincronizar();
  aoMudarPreferencias(sincronizar);
}
