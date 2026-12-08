// motion/ponteiro.js
// Efeitos que seguem o mouse: imã, tilt 3D e realce radial.
//
// Arquitetura (importa por causa do re-render):
//   - tilt e realce usam DELEGACAO num container estavel (#app). Os cartoes
//     sao recriados a cada nota salva; listener neles vazaria ou morreria.
//     Quem participa e marcado no HTML: [data-tilt], [data-realce].
//   - o imã fica em elementos estaticos do index.html, que nunca sao recriados.
//   - pointermove so guarda coordenadas; leitura de layout e escrita de estilo
//     acontecem no laco de quadros compartilhado (motion/index.js).
//   - tudo liga e desliga AO VIVO quando muda a preferencia (reduzir movimento
//     ligado, ou troca pra toque): listeners saem e estilos inline sao limpos.
//
// Tilt e imã nunca no mesmo elemento: o imã fica so no botao "Adicionar
// materia", o tilt nos KPIs e no anel.

import {
  aCadaQuadro,
  aoMudarPreferencias,
  efeitosDePonteiro,
  lerpSuave,
  limitar,
  ligarWillChange,
  desligarWillChange,
} from './index.js';

const TILT_MAX_GRAUS = 9;
const TILT_ESCALA = 1.02; // leve "levantar" do cartao enquanto apontado
const PERSPECTIVA_PX = 800;
const IMA_MAX_PX = 6;
const IMA_FORCA = 0.3;   // fracao do deslocamento do ponteiro ate o centro
const SEGUIR = 0.18;     // quanto o valor anda em direcao ao alvo por quadro (60fps)
const REPOUSO = 0.02;    // abaixo disso considera parado e limpa o estilo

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

const tilts = new Map(); // elemento -> { x, y, s, alvoX, alvoY }  (graus, graus, escala)
let tiltAtivo = null;

let realceAtivo = null;
let realceSujo = false;

const imas = new Map(); // elemento -> { x, y, alvoX, alvoY }

let pararQuadro = null;

function acordar() {
  if (!pararQuadro) pararQuadro = aCadaQuadro(quadro);
}

function quadro(dt) {
  let trabalho = false;

  // --- tilt
  if (tiltAtivo && tiltAtivo.isConnected) {
    const r = retanguloDe(tiltAtivo);
    const estado = tilts.get(tiltAtivo);
    const px = limitar((ponteiro.x - r.left) / r.width, 0, 1) - 0.5;
    const py = limitar((ponteiro.y - r.top) / r.height, 0, 1) - 0.5;
    // ponteiro a direita inclina a borda direita pra longe (rotateY positivo)
    estado.alvoY = px * 2 * TILT_MAX_GRAUS;
    estado.alvoX = -py * 2 * TILT_MAX_GRAUS;
  }

  for (const [elemento, estado] of tilts) {
    if (!elemento.isConnected) {
      tilts.delete(elemento);
      continue;
    }
    const alvoEscala = elemento === tiltAtivo ? TILT_ESCALA : 1;
    estado.x = lerpSuave(estado.x, estado.alvoX, SEGUIR, dt);
    estado.y = lerpSuave(estado.y, estado.alvoY, SEGUIR, dt);
    estado.s = lerpSuave(estado.s, alvoEscala, SEGUIR, dt);

    const parado =
      elemento !== tiltAtivo &&
      Math.abs(estado.x) < REPOUSO &&
      Math.abs(estado.y) < REPOUSO &&
      Math.abs(estado.s - 1) < 0.001;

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
    const convergiu =
      Math.abs(estado.x - estado.alvoX) < REPOUSO &&
      Math.abs(estado.y - estado.alvoY) < REPOUSO &&
      Math.abs(estado.s - alvoEscala) < 0.001;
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
    if (!tilts.has(elemento)) tilts.set(elemento, { x: 0, y: 0, s: 1, alvoX: 0, alvoY: 0 });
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
  sincronizar();
  aoMudarPreferencias(sincronizar);
}
