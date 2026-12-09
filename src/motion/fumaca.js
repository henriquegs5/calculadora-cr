// motion/fumaca.js
// "Sopro de fumaca" no clique do cartao do grafico: uma nuvem macia que se
// espalha, sobe um pouco e se dissolve. Nunca um anel geometrico.
//
// Um unico <canvas> no modulo. O cartao do grafico e recriado a cada nota
// salva, entao o canvas e MOVIDO pro cartao novo (prenderFumaca), nunca
// duplicado -- e a fumaca que estava no ar continua de onde parou.
//
// Desempenho:
//   - o desfoque nao e calculado por quadro: cada particula e um sprite
//     (gradiente radial pre-renderizado uma vez por cor) desenhado com drawImage;
//   - o laco de quadros compartilhado so roda enquanto existe particula viva.
//     Sem fumaca, o canvas fica limpo e parado.

import { aCadaQuadro, reduzMovimento } from './index.js';

const MAX_PARTICULAS = 120;
const DPR_MAX = 2;
const ARRASTO = 3.2; // 1/s: desaceleracao da velocidade inicial

let canvas = null;
let ctx = null;
let dono = null;
let observador = null;
let largura = 0;
let altura = 0;
let dpr = 1;

const particulas = [];
let pararQuadro = null;
const sprites = new Map(); // cor CSS -> canvas com o gradiente

const aleatorio = (min, max) => min + Math.random() * (max - min);

// ---------------------------------------------------------------
// CANVAS: um so, reanexado ao cartao atual
// ---------------------------------------------------------------

function garantirCanvas() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.className = 'fumaca';
  canvas.setAttribute('aria-hidden', 'true');
  ctx = canvas.getContext('2d');
}

function redimensionar(w, h) {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
  largura = w;
  altura = h;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (particulas.length > 0) desenhar(); // redimensionar limpa o canvas
}

// Chamado a cada cartao novo. Move o canvas (nao cria outro) e troca o alvo
// do ResizeObserver.
export function prenderFumaca(cartao) {
  garantirCanvas();
  if (dono === cartao && canvas.parentNode === cartao) return;
  dono = cartao;
  cartao.prepend(canvas);

  if (typeof ResizeObserver !== 'undefined') {
    observador ??= new ResizeObserver((entradas) => {
      // o canvas cobre a caixa de padding (inset: 0 dentro da borda), que e
      // exatamente clientWidth/clientHeight
      if (entradas.some((e) => e.target === dono)) {
        redimensionar(dono.clientWidth, dono.clientHeight);
      }
    });
    observador.disconnect();
    observador.observe(cartao);
  }
}

// ---------------------------------------------------------------
// SPRITES: gradiente radial macio, sem borda
// ---------------------------------------------------------------

function sprite(cor) {
  let pronto = sprites.get(cor);
  if (pronto) return pronto;

  const t = 128;
  const c = document.createElement('canvas');
  c.width = t;
  c.height = t;
  const g = c.getContext('2d');

  // queda quase gaussiana: o miolo nao tem "platô", a borda some de vez
  const grad = g.createRadialGradient(t / 2, t / 2, 0, t / 2, t / 2, t / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.66)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.3)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, t, t);

  // tinge mantendo o alfa do gradiente
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = cor;
  g.fillRect(0, 0, t, t);

  sprites.set(cor, c);
  return c;
}

// Cores vem do tema (CSS): teal em baixa opacidade no claro, nevoa clara
// teal/branca no escuro. Lidas a cada sopro, entao trocar o tema ja vale.
function coresDoTema() {
  const estilo = getComputedStyle(dono ?? document.documentElement);
  const a = estilo.getPropertyValue('--fumaca').trim() || '#10c9ca';
  const b = estilo.getPropertyValue('--fumaca-2').trim() || a;
  return [a, b];
}

// ---------------------------------------------------------------
// SIMULACAO
// ---------------------------------------------------------------

const saidaSuave = (t) => 1 - Math.pow(1 - t, 3);

function opacidade(p, t) {
  // sobe ate o pico em ~20% da vida e se dissolve devagar no fim. O pico
  // vem depois que as particulas ja se afastaram: sem isso, o primeiro
  // instante (todas no mesmo ponto) somaria opacidade e viraria uma bola.
  if (t < 0.2) {
    const u = t / 0.2;
    return p.pico * u * u * (3 - 2 * u);
  }
  return p.pico * Math.pow(1 - (t - 0.2) / 0.8, 2.2);
}

function quadro(dtMs) {
  if (!canvas || !dono?.isConnected) {
    particulas.length = 0;
    pararQuadro = null;
    return false;
  }
  const dt = dtMs / 1000;

  for (let i = particulas.length - 1; i >= 0; i--) {
    const p = particulas[i];
    p.idade += dt;
    if (p.idade >= p.vida) {
      particulas.splice(i, 1);
      continue;
    }
    const freio = Math.exp(-ARRASTO * dt);
    p.vx *= freio;
    p.vy *= freio;
    p.x += (p.vx + Math.sin(p.fase + p.idade * p.freq) * p.oscila) * dt;
    p.y += (p.vy - p.subida) * dt;
  }

  desenhar();

  if (particulas.length === 0) {
    pararQuadro = null;
    return false;
  }
  return true;
}

function desenhar() {
  ctx.clearRect(0, 0, largura, altura);
  for (const p of particulas) {
    const t = p.idade / p.vida;
    const raio = p.r0 * (1 + (p.cresce - 1) * saidaSuave(t));
    const a = opacidade(p, t);
    if (a <= 0.002) continue;
    ctx.globalAlpha = a;
    ctx.drawImage(p.sprite, p.x - raio, p.y - raio, raio * 2, raio * 2);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------
// API
// ---------------------------------------------------------------

// Sopro no ponto do clique (coordenadas de tela).
export function soprarFumaca(clientX, clientY) {
  if (!canvas || !dono?.isConnected) return;

  if (reduzMovimento()) {
    tingir();
    return;
  }

  const r = canvas.getBoundingClientRect();
  const x0 = clientX - r.left;
  const y0 = clientY - r.top;
  const [corA, corB] = coresDoTema();
  const spriteA = sprite(corA);
  const spriteB = sprite(corB);

  const quantidade = Math.round(aleatorio(18, 28));
  for (let i = 0; i < quantidade; i++) {
    const angulo = Math.random() * Math.PI * 2;
    const velocidade = aleatorio(70, 280);
    const deslocamento = aleatorio(0, 14);
    particulas.push({
      x: x0 + Math.cos(angulo) * deslocamento,
      y: y0 + Math.sin(angulo) * deslocamento,
      vx: Math.cos(angulo) * velocidade,
      vy: Math.sin(angulo) * velocidade,
      subida: aleatorio(12, 30),       // px/s pra cima
      oscila: aleatorio(6, 18),        // px/s de balanco lateral
      freq: aleatorio(2, 4.2),         // rad/s
      fase: Math.random() * Math.PI * 2,
      r0: aleatorio(20, 70),
      cresce: aleatorio(1.5, 2.5),
      pico: aleatorio(0.07, 0.16),
      idade: 0,
      vida: aleatorio(1.2, 1.6),
      sprite: Math.random() < 0.6 ? spriteA : spriteB,
    });
  }

  // cliques rapidos empilham; acima do teto saem as mais velhas
  if (particulas.length > MAX_PARTICULAS) {
    particulas.splice(0, particulas.length - MAX_PARTICULAS);
  }

  if (!pararQuadro) pararQuadro = aCadaQuadro(quadro);
}

// Movimento reduzido: nada se desloca, so um tom macio no cartao (300ms).
function tingir() {
  if (typeof canvas.animate !== 'function') return;
  const [cor] = coresDoTema();
  ctx.clearRect(0, 0, largura, altura);
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = cor;
  ctx.fillRect(0, 0, largura, altura);
  ctx.globalAlpha = 1;
  const animacao = canvas.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], {
    duration: 300,
    easing: 'ease-out',
  });
  animacao.onfinish = () => {
    if (particulas.length === 0) ctx.clearRect(0, 0, largura, altura);
  };
}

// Ao deslogar: some com o que estiver no ar.
export function zerarFumaca() {
  particulas.length = 0;
  if (ctx) ctx.clearRect(0, 0, largura, altura);
}
