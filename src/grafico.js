// grafico.js
// Grafico de evolucao do CR: SVG feito a mao, sem biblioteca.
//
// Dividido em tres partes:
//   1. CONSTRUCAO: criarCartaoGrafico monta o cartao (cabecalho, legenda,
//      rodape) e desenharPlano monta o SVG e as pilulas. O plano pode ser
//      redesenhado sozinho -- quando o dominio Y muda (serie ligada/desligada)
//      ou a largura muda em tela estreita -- sem tocar no resto do cartao, entao
//      o foco na legenda nao se perde.
//   2. ESTADO: periodo fixado, series desligadas, pilula escolhida etc. Mora
//      no MODULO, e nao no DOM, porque o painel e recriado a cada nota salva.
//   3. INTERACAO (iniciarGrafico): listeners DELEGADOS no #app, instalados
//      uma unica vez. Nenhum listener fica nos nos do cartao.
//
// Dependencia circular com render.js (ele importa criarCartaoGrafico, este
// importa as primitivas de DOM): segura, porque nenhum dos dois usa o outro
// durante a avaliacao do modulo -- so dentro de funcoes.

import { el, svg, fmt } from './render.js';
import {
  aCadaQuadro,
  lerpSuave,
  limitar,
  primeiraVez,
  reduzMovimento,
  DURACAO,
  CURVA,
} from './motion/index.js';
import { prenderFumaca, soprarFumaca, zerarFumaca } from './motion/fumaca.js';

// ---------------------------------------------------------------
// CONSTANTES
// ---------------------------------------------------------------

// Tela larga: proporcao fixa (o SVG escala com o cartao). Tela estreita: o
// viewBox acompanha a largura REAL do plano em px (escala ~1), com proporcao
// 4:3 -- assim o grafico nao vira uma faixa de 90px e os rotulos dos eixos
// ficam com o tamanho do CSS (11px), sem encolher junto.
const LARGO = {
  vb: { largura: 660, altura: 240 },
  pad: { esq: 34, dir: 16, topo: 26, baixo: 30 },
  estreito: false,
};
const PAD_ESTREITO = { esq: 32, dir: 12, topo: 22, baixo: 28 };
const consultaEstreita = window.matchMedia('(max-width: 599px)');

function geometria(larguraPx) {
  if (!consultaEstreita.matches) return LARGO;
  const largura = Math.round(limitar(larguraPx, 200, 600));
  return {
    vb: { largura, altura: Math.round(largura * 0.75) },
    pad: PAD_ESTREITO,
    estreito: true,
  };
}

// ordem importa: o acumulado desenha por cima e vem primeiro na leitura
const SERIES = {
  periodo: {
    chave: 'cr',
    legenda: 'Notas por período',
    rotulo: 'Notas do período',
    classe: 'serie-periodo',
  },
  acumulado: {
    chave: 'acumulado',
    legenda: 'CR acumulado',
    rotulo: 'CR acumulado',
    classe: 'serie-acumulado',
  },
};
const ORDEM_LEITURA = ['acumulado', 'periodo'];

const REFS = {
  mediaPeriodos: {
    rotulo: 'Média dos períodos',
    significado: 'média das notas de cada período',
    cor: 'var(--ref-media-periodos)',
  },
  mediaCrs: {
    rotulo: 'Média dos CRs',
    significado: 'média dos seus CRs acumulados',
    cor: 'var(--ref-media-crs)',
  },
  crAtual: {
    rotulo: 'CR atual',
    significado: 'seu CR acumulado no último período',
    cor: 'var(--ref-cr-atual)',
  },
};

const DICA_OCIOSA = 'Passe o mouse ou toque no gráfico';
const DICA_SEM_SERIE = 'Ligue uma série para ver os valores';

const PILULA_DISTANCIA_MIN = 16; // px entre pilulas vizinhas no eixo
const PILULA_MARGEM = 8;         // px de folga nas bordas do eixo

// cliques nesses elementos tem resposta propria: nao soltam fumaca
const CONTROLES = 'button, summary, a, input, .grafico-tabela table';

// ---------------------------------------------------------------
// ESTADO (sobrevive as reconstrucoes do cartao)
// ---------------------------------------------------------------

const estado = {
  ocultas: new Set(),   // series desligadas na legenda (padrao: as duas ligadas)
  fixado: null,         // periodo fixado por clique, Enter ou toque
  ativo: null,          // periodo sob o mouse ou o teclado
  enfaseCursor: null,   // serie mais perto do cursor no periodo ativo
  enfaseLegenda: null,  // serie apontada na legenda
  pilulaHover: null,
  pilulaFoco: null,     // so foco de TECLADO (:focus-visible)
  pilulaTocada: null,   // escolhida por clique/toque: fica ate clicar de novo
};

// Depois de desmarcar uma pilula com o mouse em cima dela, o hover nao pode
// reacender a guia na hora -- pareceria que o clique nao funcionou. Vale ate
// o ponteiro sair daquela pilula.
let hoverSuprimido = null;

const modelos = new WeakMap(); // cartao -> modelo
let cartaoAtual = null;
let ultimaLarguraPlano = 0;

// haste (linha vertical do periodo ativo): posicao animada com lerpSuave
const haste = { x: null, alvo: null };

const ponteiro = { x: 0, y: 0, sujo: false, dentroDoPlano: false };
let ultimoTipoPonteiro = 'mouse';

function modeloAtual() {
  if (!cartaoAtual || !cartaoAtual.isConnected) return null;
  return modelos.get(cartaoAtual) ?? null;
}

// ---------------------------------------------------------------
// CALCULOS AUXILIARES (so sobre numeros que o C ja devolveu)
// ---------------------------------------------------------------

function media(valores) {
  const uteis = valores.filter((v) => v !== null);
  return uteis.length === 0 ? null : uteis.reduce((a, b) => a + b, 0) / uteis.length;
}

function valoresReferencia(serie) {
  const acumulados = serie.map((p) => p.acumulado).filter((v) => v !== null);
  return {
    mediaPeriodos: media(serie.map((p) => p.cr)),
    mediaCrs: media(acumulados),
    crAtual: acumulados.at(-1) ?? null,
  };
}

const visivel = (id) => !estado.ocultas.has(id);

// Valores que o eixo Y precisa mostrar: series LIGADAS + referencias.
function valoresDoDominio(serie, valoresRef) {
  const daSerie = Object.entries(SERIES)
    .filter(([id]) => visivel(id))
    .flatMap(([, s]) => serie.map((p) => p[s.chave]));
  return [...daSerie, ...Object.values(valoresRef)].filter((v) => v !== null);
}

// O dominio acompanha os dados: min/max com folga de 0,25, arredondado pra
// meio ponto, altura minima de 1,0 e preso entre 0 e 10. Um CR entre 8,0 e
// 8,7 vira 7,5-9 em vez de 8-10 com metade do grafico vazia.
function dominioY(valores) {
  let baixo = Math.max(0, Math.floor((Math.min(...valores) - 0.25) * 2) / 2);
  let alto = Math.min(10, Math.ceil((Math.max(...valores) + 0.25) * 2) / 2);
  if (alto - baixo < 1) {
    alto = Math.min(10, baixo + 1);
    baixo = Math.max(0, alto - 1);
  }
  return { baixo, alto };
}

function ticksY(baixo, alto) {
  const altura = alto - baixo;
  const passo = altura <= 2 ? 0.5 : altura <= 5 ? 1 : 2;
  const ticks = [];
  for (let v = Math.ceil(baixo / passo) * passo; v <= alto + 1e-9; v += passo) {
    ticks.push(Math.round(v * 100) / 100);
  }
  return ticks;
}

const textoTick = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ','));

// inverso do ease-out cubico: em que fracao do TEMPO o recorte passa por x
const tempoDoProgresso = (f) => 1 - Math.cbrt(1 - Math.min(1, Math.max(0, f)));

// ---------------------------------------------------------------
// CONSTRUCAO DO CARTAO (estavel durante a vida do cartao)
// ---------------------------------------------------------------

function chaveLegenda(id) {
  const chave = svg('svg', {
    width: 18,
    height: 8,
    viewBox: '0 0 18 8',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  chave.append(svg('line', { x1: 1, y1: 4, x2: 17, y2: 4, class: `chave ${SERIES[id].classe}` }));
  return chave;
}

// Tabela com os mesmos numeros: caminho de leitura sem ponteiro (teclado,
// leitor de tela, impressao).
function criarTabelaSerie(serie) {
  const tabela = el('table', { classe: 'tabela-serie' });

  const cabecalho = el('tr');
  for (const rotulo of ['Período', 'CR do período', 'CR acumulado']) {
    cabecalho.append(el('th', { texto: rotulo, attrs: { scope: 'col' } }));
  }
  tabela.append(el('thead', { filhos: [cabecalho] }));

  const corpo = el('tbody');
  for (const ponto of serie) {
    corpo.append(
      el('tr', {
        filhos: [
          el('th', { texto: String(ponto.periodo), attrs: { scope: 'row' } }),
          el('td', { texto: fmt(ponto.cr) }),
          el('td', { texto: fmt(ponto.acumulado) }),
        ],
      })
    );
  }
  tabela.append(corpo);

  return el('details', {
    classe: 'grafico-tabela',
    filhos: [el('summary', { texto: 'Ver como tabela' }), tabela],
  });
}

// Agrupa referencias com o mesmo valor (2 casas): viram UMA pilula com ponto
// multicolorido, em vez de duas sobrepostas.
function agruparReferencias(valoresRef) {
  const grupos = new Map(); // centavos -> { valor, itens }
  for (const [id, ref] of Object.entries(REFS)) {
    const valor = valoresRef[id];
    if (valor === null) continue;
    const centavos = Math.round(valor * 100);
    if (!grupos.has(centavos)) grupos.set(centavos, { valor: centavos / 100, itens: [] });
    grupos.get(centavos).itens.push({ id, ...ref });
  }
  return [...grupos.values()];
}

const nomesDe = (grupo) => grupo.itens.map((i) => i.rotulo).join(' e ');
const significadosDe = (grupo) => grupo.itens.map((i) => i.significado).join('; ');

function fundoDoPonto(cores) {
  if (cores.length === 1) return cores[0];
  const fatia = 100 / cores.length;
  const partes = cores.map((cor, i) => `${cor} ${i * fatia}% ${(i + 1) * fatia}%`);
  return `conic-gradient(${partes.join(', ')})`;
}

function criarPilula(grupo, indice, y, alturaVb) {
  const cores = grupo.itens.map((i) => i.cor);
  const valorTexto = fmt(grupo.valor);

  const botao = el('button', {
    classe: 'pilula-ref',
    attrs: {
      type: 'button',
      'data-pill': indice,
      'aria-pressed': 'false',
      'aria-label': `${nomesDe(grupo)}: ${valorTexto}. ${significadosDe(grupo)}.`,
    },
    filhos: [
      el('span', { classe: 'pilula-ponto', attrs: { 'aria-hidden': 'true' } }),
      el('span', { classe: 'pilula-valor', texto: valorTexto }),
    ],
  });
  botao.style.setProperty('--cor-pilula', cores[0]);
  botao.style.setProperty('--ponto', fundoDoPonto(cores));
  // posicao exata como reserva; posicionarPilulas() refina em px depois
  botao.style.top = `${(y / alturaVb) * 100}%`;
  return botao;
}

export function criarCartaoGrafico(serie) {
  const cartao = el('div', { classe: 'cartao-grafico', attrs: { 'data-realce': '' } });

  const leituraTexto = el('span', { classe: 'leitura-texto', texto: DICA_OCIOSA });
  const leituraFixo = el('span', { classe: 'leitura-fixo', texto: 'fixado' });
  leituraFixo.hidden = true;
  const leitura = el('p', {
    classe: 'grafico-leitura',
    attrs: { 'aria-live': 'polite' },
    filhos: [leituraTexto, leituraFixo],
  });

  const titulo = el('div', {
    classe: 'cartao-titulo',
    filhos: [el('h2', { classe: 'bloco-titulo', texto: 'Evolução do CR' }), leitura],
  });

  const valoresRef = valoresReferencia(serie);
  const temAlgum =
    serie.some((p) => p.cr !== null || p.acumulado !== null) ||
    Object.values(valoresRef).some((v) => v !== null);

  if (!temAlgum) {
    leituraTexto.textContent = 'Sem CR calculado ainda.';
    cartao.append(
      el('div', { classe: 'cartao-cabecalho', filhos: [titulo] }),
      el('p', {
        classe: 'grafico-vazio',
        texto: 'Lance uma nota para o gráfico aparecer.',
      })
    );
    prenderFumaca(cartao);
    cartaoAtual = null;
    return cartao;
  }

  // --- area interativa (focavel) e eixo das pilulas: o conteudo e do plano
  const area = el('div', {
    classe: 'grafico-plano',
    attrs: {
      'data-plot': '',
      tabindex: 0,
      role: 'group',
      'aria-label': 'Gráfico de evolução do CR. Use as setas para trocar de período e Enter para fixar.',
    },
  });
  const eixo = el('div', { classe: 'grafico-eixo' });
  const figura = el('figure', { classe: 'grafico', filhos: [eixo, area] });

  // --- legenda (liga/desliga series)
  const legenda = el('div', {
    classe: 'seletor-series',
    attrs: { role: 'group', 'aria-label': 'Séries do gráfico' },
    filhos: Object.entries(SERIES).map(([id, s]) =>
      el('button', {
        classe: `item-grafico item-serie ${s.classe}`,
        attrs: { type: 'button', 'data-serie-botao': id, 'aria-pressed': 'true' },
        filhos: [chaveLegenda(id), el('span', { classe: 'item-rotulo', texto: s.legenda })],
      })
    ),
  });

  cartao.append(
    el('div', { classe: 'cartao-cabecalho', filhos: [titulo, legenda] }),
    figura,
    el('div', { classe: 'grafico-rodape', filhos: [criarTabelaSerie(serie)] })
  );

  const modelo = {
    cartao,
    area,
    eixo,
    serie,
    valoresRef,
    periodos: serie.map((p) => p.periodo),
    leitura,
    leituraTexto,
    leituraFixo,
    legenda,
    // preenchidos por desenharPlano
    geo: null,
    dominio: null,
    plano: null,
    paraX: null,
    paraY: null,
    gruposSerie: {},
    pontosSerie: {},
    linhaHaste: null,
    rotulos: {},
    guia: null,
    pilulas: [],
  };
  modelos.set(cartao, modelo);
  cartaoAtual = cartao;

  // periodos que sumiram (materia excluida) nao podem continuar fixados
  const existe = (p) => p !== null && modelo.periodos.includes(p);
  if (!existe(estado.fixado)) estado.fixado = null;
  if (!existe(estado.ativo)) estado.ativo = null;
  estado.pilulaHover = null;
  estado.pilulaFoco = null;

  // antes de entrar no DOM o plano nao tem largura: usa a do cartao anterior
  // ou uma estimativa pela janela; o ResizeObserver corrige se errar
  const estimativa =
    ultimaLarguraPlano || document.documentElement.clientWidth - 32 - 2 - 28 - 52;
  desenharPlano(modelo, estimativa);
  if (estado.pilulaTocada !== null && estado.pilulaTocada >= modelo.pilulas.length) {
    estado.pilulaTocada = null;
  }

  haste.x = null; // cartao novo: a haste aparece direto na posicao, sem deslizar
  pintar(modelo);
  prenderFumaca(cartao);
  observarCartao(modelo);
  return cartao;
}

// ---------------------------------------------------------------
// CONSTRUCAO DO PLANO (redesenhavel)
// ---------------------------------------------------------------

function desenharPlano(modelo, larguraPx) {
  const { serie, valoresRef } = modelo;
  const geo = geometria(larguraPx);
  const { vb, pad } = geo;
  const plot = { largura: vb.largura - pad.esq - pad.dir, altura: vb.altura - pad.topo - pad.baixo };

  const valores = valoresDoDominio(serie, valoresRef);
  const dominio = valores.length ? dominioY(valores) : { baixo: 0, alto: 10 };
  const { baixo, alto } = dominio;

  const periodos = modelo.periodos;
  const pMin = Math.min(...periodos);
  const pMax = Math.max(...periodos);

  // periodo (e nao indice) no eixo x: um salto de 2 pra 4 e um periodo sem
  // materia, e comprimir isso mentiria sobre a trajetoria
  const paraX = (p) =>
    pMin === pMax ? pad.esq + plot.largura / 2 : pad.esq + ((p - pMin) / (pMax - pMin)) * plot.largura;
  const paraY = (v) => pad.topo + (1 - (v - baixo) / (alto - baixo)) * plot.altura;

  const plano = svg('svg', {
    class: 'grafico-svg',
    viewBox: `0 0 ${vb.largura} ${vb.altura}`,
    'aria-hidden': 'true',
    focusable: 'false',
  });

  // --- grade
  const grade = svg('g', { class: 'grafico-grade' });
  for (const tick of ticksY(baixo, alto)) {
    const y = paraY(tick);
    grade.append(svg('line', { x1: pad.esq, y1: y, x2: pad.esq + plot.largura, y2: y, class: 'grade-linha' }));
    const texto = svg('text', { x: pad.esq - 8, y: y + 4, class: 'grade-rotulo fim' });
    texto.textContent = textoTick(tick);
    grade.append(texto);
  }
  for (const ponto of serie) {
    const texto = svg('text', { x: paraX(ponto.periodo), y: vb.altura - 9, class: 'grade-rotulo meio' });
    texto.textContent = String(ponto.periodo);
    grade.append(texto);
  }
  plano.append(grade);

  // --- referencias: marca curta no eixo, na altura exata de cada valor
  const grupos = agruparReferencias(valoresRef);
  const marcas = svg('g', { class: 'grafico-marcas-ref' });
  for (const grupo of grupos) {
    const y = paraY(grupo.valor);
    const marca = svg('line', { x1: pad.esq - 4, x2: pad.esq + 5, y1: y, y2: y, class: 'marca-ref' });
    marca.style.setProperty('--cor', grupo.itens[0].cor);
    marcas.append(marca);
  }
  plano.append(marcas);

  // --- guia tracejada de uma pilula
  const guia = svg('line', {
    class: 'grafico-guia',
    x1: pad.esq,
    x2: pad.esq + plot.largura,
    y1: 0,
    y2: 0,
  });
  plano.append(guia);

  // --- series
  const gruposSerie = {};
  const pontosSerie = {};
  for (const [id, { chave, classe }] of Object.entries(SERIES)) {
    const grupo = svg('g', { class: `serie-grupo ${classe}` });
    const pontos = new Map();

    const comValor = serie.filter((p) => p[chave] !== null);
    if (comValor.length > 1) {
      const d = comValor
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${paraX(p.periodo)} ${paraY(p[chave])}`)
        .join(' ');
      grupo.append(svg('path', { d, class: `linha ${classe}` }));
    }
    for (const p of comValor) {
      const x = paraX(p.periodo);
      const y = paraY(p[chave]);
      const circulo = svg('circle', { cx: x, cy: y, r: id === 'acumulado' ? 4 : 3, class: `ponto ${classe}` });
      grupo.append(circulo);
      pontos.set(p.periodo, { circulo, x, y, valor: p[chave] });
    }

    gruposSerie[id] = grupo;
    pontosSerie[id] = pontos;
    plano.append(grupo);
  }

  // --- haste do periodo ativo + rotulos de valor (sem caixa)
  const linhaHaste = svg('line', {
    class: 'grafico-haste',
    x1: 0,
    x2: 0,
    y1: pad.topo,
    y2: pad.topo + plot.altura,
  });
  plano.append(linhaHaste);

  const rotulos = {};
  for (const [id, { classe }] of Object.entries(SERIES)) {
    const texto = svg('text', { class: `rotulo-valor ${classe}`, x: 0, y: 0 });
    rotulos[id] = texto;
    plano.append(texto);
  }

  // --- pilulas
  const pilulas = grupos.map((grupo, i) => {
    const y = paraY(grupo.valor);
    return { botao: criarPilula(grupo, i, y, vb.altura), grupo, y };
  });

  // a pilula focada por teclado tem que continuar focada depois do redesenho
  const focoPilula = modelo.eixo.contains(document.activeElement)
    ? document.activeElement.dataset.pill
    : null;

  modelo.area.replaceChildren(plano);
  modelo.eixo.replaceChildren(...pilulas.map((p) => p.botao));
  if (focoPilula !== null) modelo.eixo.querySelector(`[data-pill="${focoPilula}"]`)?.focus();

  modelo.area.classList.toggle('estreito', geo.estreito);
  Object.assign(modelo, {
    geo,
    plot,
    dominio,
    plano,
    paraX,
    paraY,
    gruposSerie,
    pontosSerie,
    linhaHaste,
    rotulos,
    guia,
    pilulas,
  });

  if (modelo.eixo.isConnected) posicionarPilulas(modelo);
}

// Redesenha o plano sem tocar no resto do cartao. A troca e uma transicao
// curta de opacidade (as linhas nao "redesenham" de novo).
function redesenharPlano(modelo) {
  desenharPlano(modelo, modelo.area.clientWidth || ultimaLarguraPlano);
  haste.x = null;
  pintar(modelo);
  if (!reduzMovimento() && typeof modelo.plano.animate === 'function') {
    modelo.plano.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: CURVA.saida });
  }
}

const mesmoDominio = (a, b) => a.baixo === b.baixo && a.alto === b.alto;

// ---------------------------------------------------------------
// TAMANHO: pilulas em px reais e viewBox da tela estreita
// ---------------------------------------------------------------

// Um unico ResizeObserver no modulo: trocado de alvo a cada cartao novo, pra
// nao acumular observadores de cartoes que ja sairam do DOM.
let observador = null;

function observarCartao(modelo) {
  if (typeof ResizeObserver === 'undefined') return;
  observador ??= new ResizeObserver(() => {
    const atual = modeloAtual();
    if (!atual) return;
    const largura = atual.area.clientWidth;
    if (largura > 0) ultimaLarguraPlano = largura;

    // trocou de faixa (largo <-> estreito) ou, no estreito, a largura real
    // se afastou do viewBox: redesenha pra manter a escala ~1
    const estreitoAgora = consultaEstreita.matches;
    const precisa =
      largura > 0 &&
      (estreitoAgora !== atual.geo.estreito ||
        (estreitoAgora && Math.abs(largura - atual.geo.vb.largura) / atual.geo.vb.largura > 0.06));
    if (precisa) {
      desenharPlano(atual, largura);
      haste.x = null;
      pintar(atual);
    } else {
      posicionarPilulas(atual);
    }
  });
  observador.disconnect();
  observador.observe(modelo.area);
  observador.observe(modelo.eixo);
}

function posicionarPilulas(modelo) {
  const altura = modelo.eixo.clientHeight;
  if (altura === 0) return;
  const alturaVb = modelo.geo.vb.altura;

  const itens = modelo.pilulas
    .map((p) => ({ ...p, exato: (p.y / alturaVb) * altura }))
    .sort((a, b) => a.exato - b.exato);

  // de cima pra baixo: cada uma no minimo 16px abaixo da anterior...
  const pos = [];
  itens.forEach((item, i) => {
    const minimo = i === 0 ? PILULA_MARGEM : pos[i - 1] + PILULA_DISTANCIA_MIN;
    pos.push(Math.max(item.exato, minimo));
  });
  // ...e, se estourou embaixo, empurra de volta pra cima
  for (let i = itens.length - 1; i >= 0; i--) {
    const maximo = i === itens.length - 1 ? altura - PILULA_MARGEM : pos[i + 1] - PILULA_DISTANCIA_MIN;
    pos[i] = Math.min(pos[i], maximo);
  }

  itens.forEach((item, i) => {
    const empurrao = pos[i] - item.exato;
    item.botao.style.setProperty('--empurrao', `${empurrao.toFixed(1)}px`);
    item.botao.classList.toggle('empurrada', Math.abs(empurrao) > 0.5);
  });
}

// ---------------------------------------------------------------
// PINTURA: aplica o estado ao DOM do cartao
// ---------------------------------------------------------------

function periodoMostrado() {
  return estado.ativo ?? estado.fixado;
}

function pilulaMostrada() {
  return estado.pilulaHover ?? estado.pilulaFoco ?? estado.pilulaTocada;
}

function textoLeitura(modelo) {
  const iPilula = pilulaMostrada();
  if (iPilula !== null && modelo.pilulas[iPilula]) {
    const { grupo } = modelo.pilulas[iPilula];
    return `${nomesDe(grupo)} · ${fmt(grupo.valor)} — ${significadosDe(grupo)}`;
  }

  const periodo = periodoMostrado();
  if (periodo === null) {
    return Object.keys(SERIES).some(visivel) ? DICA_OCIOSA : DICA_SEM_SERIE;
  }

  const partes = [`Período ${periodo}`];
  for (const id of ORDEM_LEITURA) {
    if (!visivel(id)) continue;
    const ponto = modelo.pontosSerie[id].get(periodo);
    if (ponto) partes.push(`${SERIES[id].rotulo} ${fmt(ponto.valor)}`);
  }
  return partes.join(' · ');
}

function atualizarLeitura(modelo) {
  const texto = textoLeitura(modelo);
  const fixadoVisivel =
    pilulaMostrada() === null && estado.fixado !== null && periodoMostrado() === estado.fixado;

  const mudou = modelo.leituraTexto.textContent !== texto;
  modelo.leituraTexto.textContent = texto;
  // no desktop a linha e unica e pode cortar com reticencias: o texto inteiro
  // fica no title, e as pilulas tem o significado completo no aria-label
  modelo.leitura.title = texto;
  modelo.leituraFixo.hidden = !fixadoVisivel;
  modelo.leitura.classList.toggle('ociosa', texto === DICA_OCIOSA || texto === DICA_SEM_SERIE);

  // troca curta de texto (<=150ms): so opacidade, sem deslocar a linha
  if (mudou && typeof modelo.leituraTexto.animate === 'function') {
    modelo.leituraTexto.animate([{ opacity: 0.3 }, { opacity: 1 }], {
      duration: 140,
      easing: CURVA.saida,
    });
  }
}

function posicionarRotulos(modelo, periodo) {
  const { pad } = modelo.geo;
  const { plot } = modelo;
  const ativos = ORDEM_LEITURA.filter((id) => visivel(id) && modelo.pontosSerie[id].has(periodo))
    .map((id) => ({ id, ...modelo.pontosSerie[id].get(periodo) }))
    .sort((a, b) => a.y - b.y); // o de cima primeiro

  for (const id of Object.keys(SERIES)) {
    modelo.rotulos[id].classList.toggle('visivel', ativos.some((a) => a.id === id));
  }

  const baseDoPlano = pad.topo + plot.altura;
  // perto da borda direita, o rotulo vira pro lado de dentro
  const ladoPadrao = (x) => (x > pad.esq + plot.largura - 44 ? 'esquerda' : 'direita');

  ativos.forEach((ponto, i) => {
    const texto = modelo.rotulos[ponto.id];
    texto.textContent = fmt(ponto.valor);

    let lado = ladoPadrao(ponto.x);
    let y;

    if (i === 0) {
      // o de cima vai acima do ponto; sem espaco no topo do SVG, desce
      y = ponto.y - 9 >= 12 ? ponto.y - 9 : ponto.y + 16;
    } else if (ponto.y + 16 <= baseDoPlano - 2) {
      // o de baixo vai abaixo -- os dois nunca se cruzam
      y = ponto.y + 16;
    } else {
      // colado na base: abaixo encostaria nos numeros do eixo X. Fica na
      // altura do proprio ponto, do lado oposto ao rotulo de cima.
      y = ponto.y + 4;
      lado = ladoPadrao(ponto.x) === 'direita' ? 'esquerda' : 'direita';
      if (ponto.x - 9 - 30 < pad.esq) lado = 'direita'; // sem espaco a esquerda
    }

    texto.setAttribute('x', lado === 'esquerda' ? ponto.x - 9 : ponto.x + 9);
    texto.setAttribute('text-anchor', lado === 'esquerda' ? 'end' : 'start');
    texto.setAttribute('y', y);
  });
}

function pintar(modelo) {
  if (!modelo || !modelo.plano) return;
  const periodo = periodoMostrado();
  const enfase = [estado.enfaseLegenda, estado.enfaseCursor].find((id) => id && visivel(id)) ?? null;

  // series: visibilidade e enfase
  for (const [id, grupo] of Object.entries(modelo.gruposSerie)) {
    const ligada = visivel(id);
    grupo.classList.toggle('visivel', ligada);
    grupo.classList.toggle('enfatizada', ligada && enfase === id);
    grupo.classList.toggle('atenuada', ligada && enfase !== null && enfase !== id);

    for (const [p, { circulo }] of modelo.pontosSerie[id]) {
      circulo.classList.toggle('ativo', ligada && p === periodo);
    }
  }

  for (const botao of modelo.legenda.querySelectorAll('[data-serie-botao]')) {
    const ligada = visivel(botao.dataset.serieBotao);
    botao.setAttribute('aria-pressed', String(ligada));
    botao.classList.toggle('ligada', ligada);
  }

  // haste e rotulos
  const temPeriodo =
    periodo !== null && Object.keys(SERIES).some((id) => visivel(id) && modelo.pontosSerie[id].has(periodo));
  modelo.linhaHaste.classList.toggle('visivel', temPeriodo);
  if (temPeriodo) {
    haste.alvo = modelo.paraX(periodo);
    if (haste.x === null || reduzMovimento()) {
      haste.x = haste.alvo;
      escreverHaste(modelo);
    } else {
      acordar();
    }
    posicionarRotulos(modelo, periodo);
  } else {
    haste.alvo = null;
    haste.x = null;
    for (const texto of Object.values(modelo.rotulos)) texto.classList.remove('visivel');
  }

  // pilulas e guia
  const iPilula = pilulaMostrada();
  modelo.pilulas.forEach(({ botao }, i) => {
    botao.classList.toggle('ativa', i === iPilula);
    botao.setAttribute('aria-pressed', String(i === estado.pilulaTocada));
  });
  const pilula = iPilula !== null ? modelo.pilulas[iPilula] : null;
  if (pilula) {
    modelo.guia.setAttribute('y1', pilula.y);
    modelo.guia.setAttribute('y2', pilula.y);
    modelo.guia.style.setProperty('--cor', pilula.grupo.itens[0].cor);
  }
  modelo.guia.classList.toggle('visivel', !!pilula);

  modelo.area.classList.toggle('com-fixado', estado.fixado !== null);
  atualizarLeitura(modelo);
}

function escreverHaste(modelo) {
  modelo.linhaHaste.setAttribute('x1', haste.x.toFixed(2));
  modelo.linhaHaste.setAttribute('x2', haste.x.toFixed(2));
}

// ---------------------------------------------------------------
// GEOMETRIA DO PONTEIRO
// ---------------------------------------------------------------

function paraViewBox(modelo, clientX, clientY) {
  const r = modelo.plano.getBoundingClientRect();
  if (r.width === 0) return null;
  const { vb } = modelo.geo;
  return {
    x: ((clientX - r.left) / r.width) * vb.largura,
    y: ((clientY - r.top) / r.height) * vb.altura,
  };
}

// periodos que tem valor em alguma serie LIGADA, em ordem
function periodosNavegaveis(modelo) {
  return modelo.periodos.filter((p) =>
    Object.keys(SERIES).some((id) => visivel(id) && modelo.pontosSerie[id].has(p))
  );
}

function periodoMaisProximo(modelo, xVb) {
  let melhor = null;
  let distancia = Infinity;
  for (const p of periodosNavegaveis(modelo)) {
    const d = Math.abs(modelo.paraX(p) - xVb);
    if (d < distancia) {
      distancia = d;
      melhor = p;
    }
  }
  return melhor;
}

function serieMaisProxima(modelo, periodo, yVb) {
  let melhor = null;
  let distancia = Infinity;
  for (const id of Object.keys(SERIES)) {
    if (!visivel(id)) continue;
    const ponto = modelo.pontosSerie[id].get(periodo);
    if (!ponto) continue;
    const d = Math.abs(ponto.y - yVb);
    if (d < distancia) {
      distancia = d;
      melhor = id;
    }
  }
  return melhor;
}

// ---------------------------------------------------------------
// LACO DE QUADROS: ponteiro -> periodo, e haste deslizando
// ---------------------------------------------------------------

let pararQuadro = null;

function acordar() {
  if (!pararQuadro) pararQuadro = aCadaQuadro(quadro);
}

function quadro(dt) {
  const modelo = modeloAtual();
  if (!modelo) {
    pararQuadro = null;
    return false;
  }

  if (ponteiro.sujo && ponteiro.dentroDoPlano) {
    ponteiro.sujo = false;
    const vb = paraViewBox(modelo, ponteiro.x, ponteiro.y);
    if (vb) {
      const periodo = periodoMaisProximo(modelo, vb.x);
      const enfase = periodo === null ? null : serieMaisProxima(modelo, periodo, vb.y);
      if (periodo !== estado.ativo || enfase !== estado.enfaseCursor) {
        estado.ativo = periodo;
        estado.enfaseCursor = enfase;
        pintar(modelo);
      }
    }
  }

  let trabalho = false;
  if (haste.alvo !== null && haste.x !== null) {
    if (Math.abs(haste.x - haste.alvo) > 0.05) {
      haste.x = lerpSuave(haste.x, haste.alvo, 0.28, dt);
      trabalho = true;
    } else {
      haste.x = haste.alvo;
    }
    escreverHaste(modelo);
  }

  if (!trabalho && !ponteiro.sujo) {
    pararQuadro = null;
    return false;
  }
  return true;
}

// ---------------------------------------------------------------
// ACOES
// ---------------------------------------------------------------

function alternarFixado(modelo, periodo) {
  if (periodo === null) return;
  estado.fixado = estado.fixado === periodo ? null : periodo;
  estado.pilulaTocada = null; // fixar um periodo desmarca a pilula
  pintar(modelo);
}

function soltarTudo() {
  const modelo = modeloAtual();
  if (estado.fixado === null && estado.pilulaTocada === null) return;
  estado.fixado = null;
  estado.pilulaTocada = null;
  pintar(modelo);
}

function alternarPilula(modelo, i) {
  if (estado.pilulaTocada === i) {
    estado.pilulaTocada = null;
    // o mouse continua em cima: sem isso a guia ficaria acesa pelo hover
    estado.pilulaHover = null;
    hoverSuprimido = i;
  } else {
    estado.pilulaTocada = i;
    hoverSuprimido = null;
  }
  pintar(modelo);
}

function alternarSerie(modelo, id) {
  if (estado.ocultas.has(id)) estado.ocultas.delete(id);
  else estado.ocultas.add(id);

  // o dominio Y depende das series ligadas: se mudou, redesenha o plano
  const valores = valoresDoDominio(modelo.serie, modelo.valoresRef);
  const novo = valores.length ? dominioY(valores) : modelo.dominio;
  if (!mesmoDominio(novo, modelo.dominio)) redesenharPlano(modelo);
  else pintar(modelo);
}

function moverPeriodo(modelo, passo) {
  const lista = periodosNavegaveis(modelo);
  if (lista.length === 0) return;
  const atual = periodoMostrado();
  const i = lista.indexOf(atual);
  const proximo =
    i === -1 ? (passo > 0 ? 0 : lista.length - 1) : Math.max(0, Math.min(lista.length - 1, i + passo));
  estado.ativo = lista[proximo];
  estado.enfaseCursor = null;
  pintar(modelo);
}

// ---------------------------------------------------------------
// LISTENERS DELEGADOS (instalados uma vez, no #app)
// ---------------------------------------------------------------

const modeloDoEvento = (evento) => {
  const cartao = evento.target instanceof Element ? evento.target.closest('.cartao-grafico') : null;
  return cartao ? modelos.get(cartao) ?? null : null;
};

const focoDeTeclado = (elemento) => {
  try {
    return elemento.matches(':focus-visible');
  } catch {
    return true; // navegador sem :focus-visible: trata todo foco como teclado
  }
};

function aoMover(evento) {
  ultimoTipoPonteiro = evento.pointerType || 'mouse';
  if (evento.pointerType !== 'mouse') return;

  const alvo = evento.target instanceof Element ? evento.target : null;
  const modelo = modeloAtual();
  if (!modelo) return;

  const botaoSerie = alvo?.closest('[data-serie-botao]');
  const pilula = alvo?.closest('[data-pill]');
  const noPlano = !!alvo?.closest('[data-plot]');

  let mudou = false;

  const novaLegenda = botaoSerie ? botaoSerie.dataset.serieBotao : null;
  if (novaLegenda !== estado.enfaseLegenda) {
    estado.enfaseLegenda = novaLegenda;
    mudou = true;
  }

  let novaPilula = pilula ? Number(pilula.dataset.pill) : null;
  if (hoverSuprimido !== null && novaPilula !== hoverSuprimido) hoverSuprimido = null;
  if (novaPilula === hoverSuprimido) novaPilula = null;
  if (novaPilula !== estado.pilulaHover) {
    estado.pilulaHover = novaPilula;
    mudou = true;
  }

  if (noPlano) {
    ponteiro.x = evento.clientX;
    ponteiro.y = evento.clientY;
    ponteiro.sujo = true;
    ponteiro.dentroDoPlano = true;
    acordar();
  } else if (ponteiro.dentroDoPlano) {
    ponteiro.dentroDoPlano = false;
    ponteiro.sujo = false;
    estado.ativo = null;
    estado.enfaseCursor = null;
    mudou = true;
  }

  if (mudou) pintar(modelo);
}

function aoSairDoApp() {
  const modelo = modeloAtual();
  ponteiro.dentroDoPlano = false;
  ponteiro.sujo = false;
  hoverSuprimido = null;
  const havia =
    estado.ativo !== null || estado.enfaseCursor || estado.enfaseLegenda || estado.pilulaHover !== null;
  estado.ativo = null;
  estado.enfaseCursor = null;
  estado.enfaseLegenda = null;
  estado.pilulaHover = null;
  if (havia) pintar(modelo);
}

function aoApertar(evento) {
  ultimoTipoPonteiro = evento.pointerType || 'mouse';
}

function aoClicar(evento) {
  const alvo = evento.target instanceof Element ? evento.target : null;
  const modelo = modeloDoEvento(evento);

  // clique fora do cartao solta periodo e pilula
  if (!modelo) {
    if (alvo && !alvo.closest('.cartao-grafico')) soltarTudo();
    return;
  }

  const botaoSerie = alvo.closest('[data-serie-botao]');
  if (botaoSerie) {
    alternarSerie(modelo, botaoSerie.dataset.serieBotao);
    return;
  }

  const pilula = alvo.closest('[data-pill]');
  if (pilula) {
    alternarPilula(modelo, Number(pilula.dataset.pill));
    return;
  }

  // fundo do cartao (cabecalho, plano, respiro): fumaca. Controles nao.
  // evento.detail === 0 e "clique" de teclado (Enter/Espaco): sem ponto de origem.
  if (!alvo.closest(CONTROLES) && evento.detail !== 0) {
    soprarFumaca(evento.clientX, evento.clientY);
  }

  if (alvo.closest('[data-plot]')) {
    const vb = paraViewBox(modelo, evento.clientX, evento.clientY);
    if (!vb) return;
    const periodo = periodoMaisProximo(modelo, vb.x);
    if (periodo === null) return;

    if (ultimoTipoPonteiro !== 'mouse') {
      // toque: nao existe hover, entao o periodo tocado vira o mostrado
      estado.ativo = null;
      estado.enfaseCursor = serieMaisProxima(modelo, periodo, vb.y);
    }
    alternarFixado(modelo, periodo);
  }
}

function aoTeclar(evento) {
  const alvo = evento.target instanceof Element ? evento.target : null;
  const modelo = modeloDoEvento(evento);

  if (modelo && alvo?.matches('[data-plot]')) {
    if (evento.key === 'ArrowRight' || evento.key === 'ArrowLeft') {
      evento.preventDefault();
      moverPeriodo(modelo, evento.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (evento.key === 'Enter' || evento.key === ' ') {
      evento.preventDefault();
      alternarFixado(modelo, periodoMostrado() ?? periodosNavegaveis(modelo).at(-1) ?? null);
      return;
    }
  }

  // Esc solta, a menos que outro componente (formulario, edicao) ja tenha
  // tratado a tecla
  if (evento.key === 'Escape' && !evento.defaultPrevented) {
    if (estado.fixado !== null || estado.pilulaTocada !== null) {
      soltarTudo();
      evento.preventDefault();
    }
  }
}

function aoFocar(evento) {
  const alvo = evento.target instanceof Element ? evento.target : null;
  const modelo = modeloDoEvento(evento);
  if (!modelo || !alvo) return;

  // so foco de teclado mostra coisas: o foco que vem junto com um clique
  // seguraria a guia acesa depois de desmarcar a pilula
  if (!focoDeTeclado(alvo)) return;

  if (alvo.matches('[data-plot]')) {
    if (periodoMostrado() === null) {
      estado.ativo = periodosNavegaveis(modelo).at(-1) ?? null;
      pintar(modelo);
    }
    return;
  }

  const pilula = alvo.closest('[data-pill]');
  if (pilula) {
    estado.pilulaFoco = Number(pilula.dataset.pill);
    pintar(modelo);
  }
}

function aoDesfocar(evento) {
  const alvo = evento.target instanceof Element ? evento.target : null;
  const modelo = modeloDoEvento(evento);
  if (!modelo || !alvo) return;

  if (alvo.matches('[data-plot]') && !ponteiro.dentroDoPlano) {
    estado.ativo = null;
    estado.enfaseCursor = null;
    pintar(modelo);
    return;
  }

  if (alvo.closest('[data-pill]') && estado.pilulaFoco !== null) {
    estado.pilulaFoco = null;
    pintar(modelo);
  }
}

let raizInstalada = null;

// Chamado uma vez por main.js. Os listeners vivem no #app (estavel) e acham
// o cartao atual pelo alvo do evento.
export function iniciarGrafico(raizApp) {
  if (raizInstalada || !raizApp) return;
  raizInstalada = raizApp;

  const passivo = { passive: true };
  raizApp.addEventListener('pointermove', aoMover, passivo);
  raizApp.addEventListener('pointerdown', aoApertar, passivo);
  raizApp.addEventListener('pointerleave', aoSairDoApp, passivo);
  raizApp.addEventListener('click', aoClicar);
  raizApp.addEventListener('keydown', aoTeclar);
  raizApp.addEventListener('focusin', aoFocar);
  raizApp.addEventListener('focusout', aoDesfocar);
}

// Esquece o que foi fixado (ao deslogar).
export function zerarGrafico() {
  estado.ocultas.clear();
  estado.fixado = null;
  estado.ativo = null;
  estado.enfaseCursor = null;
  estado.enfaseLegenda = null;
  estado.pilulaHover = null;
  estado.pilulaFoco = null;
  estado.pilulaTocada = null;
  hoverSuprimido = null;
  haste.x = null;
  haste.alvo = null;
  zerarFumaca();
}

// ---------------------------------------------------------------
// ENTRADA (uma vez por sessao)
// ---------------------------------------------------------------

// Chamado junto com a revelacao do cartao. As linhas se revelam da esquerda
// pra direita por clip-path (funciona igual na linha tracejada), e cada ponto
// "estoura" quando o recorte passa por ele.
export function animarEntradaGrafico(cartao) {
  const modelo = cartao ? modelos.get(cartao) : null;
  if (!modelo || !cartao.isConnected) return;

  // as pilulas so podem ser afastadas depois que o eixo tem altura real
  posicionarPilulas(modelo);

  if (!primeiraVez('draw:chart')) return;

  const grupos = Object.values(modelo.gruposSerie);

  if (reduzMovimento()) {
    for (const grupo of grupos) {
      grupo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'linear' });
    }
    return;
  }

  const duracao = DURACAO.desenho;
  for (const grupo of grupos) {
    grupo.animate(
      [{ clipPath: 'inset(0 100% 0 0) view-box' }, { clipPath: 'inset(0 0 0 0) view-box' }],
      { duration: duracao, easing: CURVA.saida, fill: 'backwards' }
    );
  }

  const largura = modelo.geo.vb.largura;
  for (const pontos of Object.values(modelo.pontosSerie)) {
    let ordem = 0;
    for (const { circulo, x } of pontos.values()) {
      const atraso = Math.max(tempoDoProgresso(x / largura) * duracao, ordem * 30);
      circulo.animate([{ transform: 'scale(0)' }, { transform: 'scale(1)' }], {
        duration: 220,
        delay: atraso,
        easing: CURVA.toque,
        fill: 'backwards',
      });
      ordem++;
    }
  }
}
