// main.js
// Ponto de entrada: liga eventos, autenticacao e o store a interface.
// A construcao do DOM em si mora em src/render.js.
//
// Detalhe que importa: a lista e reconciliada por id em vez de recriada do
// zero. Sem isso, toda animacao de entrada tocaria de novo a cada mudanca e a
// tela inteira "piscaria" ao lancar uma unica nota.

import * as auth from './src/auth.js';
import * as store from './src/store.js';
import { validarMateria } from './src/validacao.js';
import {
  el,
  criarLinha,
  criarLinhaEdicao,
  criarPeriodo,
  criarBlocoConsolidado,
  criarFormularioMateria,
  criarPainelEstatisticas,
} from './src/render.js';
import { reduzMovimento as reduzirMovimento, zerarRegistro } from './src/motion/index.js';
import { revelar } from './src/motion/revelar.js';
import { animarContadores } from './src/motion/contar.js';
import { observarCabecalhosFixos } from './src/motion/fixo.js';
import { iniciarPonteiro } from './src/motion/ponteiro.js';
import { iniciarGrafico, animarEntradaGrafico, zerarGrafico } from './src/grafico.js';
import { iniciarTema } from './src/tema.js';

const $ = (id) => document.getElementById(id);

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------
// AVISOS
// ---------------------------------------------------------------

function avisar(mensagem, tipo = 'erro') {
  const node = $('aviso-auth');
  node.textContent = mensagem;
  node.className = `aviso-auth ${tipo === 'erro' ? 'e-erro' : 'e-sucesso'}`;
  node.hidden = false;
}

const limparAviso = () => { $('aviso-auth').hidden = true; };

// Falha dentro do app (salvar nota, excluir, ajustar media) aparece num aviso
// discreto, e nao num alert: o alert bloqueia a pagina e joga fora o contexto
// visual de onde o erro aconteceu.
let toast = null;
let timerToast = null;

function avisarApp(mensagem) {
  if (!toast) {
    toast = el('div', {
      classe: 'toast',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    document.body.append(toast);
  }

  toast.textContent = mensagem;
  toast.classList.add('visivel');

  clearTimeout(timerToast);
  timerToast = setTimeout(() => toast.classList.remove('visivel'), 4600);
}

// Troca o rotulo do botao por um spinner enquanto a acao roda.
async function comCarregamento(botao, acao) {
  const original = botao.textContent;
  botao.disabled = true;
  botao.textContent = '';
  botao.append(el('span', { classe: 'girando' }));

  try {
    return await acao();
  } finally {
    botao.disabled = false;
    botao.textContent = original;
  }
}

// ---------------------------------------------------------------
// AUTENTICACAO
// ---------------------------------------------------------------

$('form-auth').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  limparAviso();

  await comCarregamento($('btnEntrar'), async () => {
    try {
      await auth.entrar($('email').value, $('senha').value);
    } catch (e) {
      avisar(e.message);
    }
  });
});

$('btnCadastrar').addEventListener('click', async () => {
  limparAviso();

  await comCarregamento($('btnCadastrar'), async () => {
    try {
      await auth.cadastrar($('email').value, $('senha').value);
      avisar('Conta criada. Se a confirmação por email estiver ativa, confirme antes de entrar.', 'sucesso');
    } catch (e) {
      avisar(e.message);
    }
  });
});

$('btnSair').addEventListener('click', () => auth.sair());

auth.aoMudarAuth(async (usuario) => {
  $('tela-auth').hidden = !!usuario;
  $('app').hidden = !usuario;

  if (!usuario) {
    // sessao seguinte nao comeca vendo restos do boletim de quem saiu
    store.limpar();
    zerarUi();
    return;
  }

  // o app acabou de sair do `hidden`: o cabecalho entra uma vez por sessao
  // (eventos repetidos, como renovacao de token, nao reanimam: chave ja marcada)
  revelar(document.querySelector('.cabecalho'), 'reveal:cabecalho');

  try {
    await store.carregar();
  } catch (e) {
    avisarApp(e.message);
  }
});

// ---------------------------------------------------------------
// ESTADO DE INTERFACE
// ---------------------------------------------------------------
// Nada aqui vai pro banco: ordenacao, filtro do grafico e linha em edicao sao
// estado de tela e nao sobrevivem ao recarregamento -- de proposito.

// Ordenacao e POR PERIODO, nao global: clicar no cabecalho do periodo 2 nao
// pode reordenar o periodo 1.
const ordensPorPeriodo = new Map(); // periodo -> { coluna, direcao }

// A visao consolidada e um bloco unico, entao tem um estado so.
let ordemConsolidada = null;

let editando = null;      // id da materia com a linha aberta em edicao
let linhaEdicao = null;   // o no dela, reaproveitado entre renderizacoes

// reconciliacao
const idsRenderizados = new Set();
const cacheLinhas = new Map();  // id -> { assinatura, node }
let crAnterior = null;
// O destaque de "materia nova" so vale pra o que foi adicionado DEPOIS do
// carregamento: na primeira pintura (ou ao logar de novo) todo id e "novo"
// pro conjunto acima, e destacar o boletim inteiro nao diria nada.
let cargaInicialFeita = false;
// "esta secao ja entrou?" mora no registro de motion/index.js (chaves
// reveal:*), que sobrevive aos re-renders e e zerado no logout.

function zerarUi() {
  idsRenderizados.clear();
  cacheLinhas.clear();
  ordensPorPeriodo.clear();
  ordemConsolidada = null;
  editando = null;
  linhaEdicao = null;
  crAnterior = null;
  cargaInicialFeita = false;
  zerarRegistro(); // proxima sessao ve as entradas de novo e nao herda valores
  zerarGrafico();  // e nao herda periodo fixado nem series desligadas
  fecharForm();
  $('lista-periodos').replaceChildren();
  $('painel-stats').replaceChildren();
  $('estado-vazio').hidden = true;
  $('contagem-materias').textContent = '0 matérias';
  animarCr(null);
}

// ---------------------------------------------------------------
// VISOES  (por periodo / consolidada)
// ---------------------------------------------------------------

const ROTA_CONSOLIDADO = '#/consolidado';

const visaoAtual = () =>
  location.hash === ROTA_CONSOLIDADO ? 'consolidado' : 'periodos';

function atualizarNav(visao) {
  for (const [id, alvo] of [['link-periodos', 'periodos'], ['link-consolidado', 'consolidado']]) {
    const link = $(id);
    link.classList.toggle('ativo', alvo === visao);
    if (alvo === visao) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

window.addEventListener('hashchange', () => {
  editando = null;
  linhaEdicao = null;
  renderizar();
});

// ---------------------------------------------------------------
// FORMULARIO DE CRIACAO  (painel expansivel)
// ---------------------------------------------------------------

const formMateria = criarFormularioMateria({
  aoSubmeter: adicionar,
  aoCancelar: () => fecharForm({ devolverFoco: true }),
});
$('painel-form').append(formMateria.form);

function abrirForm() {
  $('painel-form').hidden = false;
  $('btnAbrirForm').setAttribute('aria-expanded', 'true');
  formMateria.mostrarErro(null);
  formMateria.focar();
}

function fecharForm({ devolverFoco = false } = {}) {
  $('painel-form').hidden = true;
  $('btnAbrirForm').setAttribute('aria-expanded', 'false');
  if (devolverFoco) $('btnAbrirForm').focus();
}

$('btnAbrirForm').addEventListener('click', () => {
  if ($('painel-form').hidden) abrirForm();
  else fecharForm({ devolverFoco: true });
});

async function adicionar(dados) {
  formMateria.mostrarErro(null);

  // Validar antes de chamar o banco: o unico caminho de erro comum aqui e
  // esquecer nome ou periodo, e mostrar isso no proprio painel e mais direto
  // que esperar a ida e volta.
  const { valido, erros } = validarMateria(dados);
  if (!valido) {
    formMateria.mostrarErro(erros.join(' '));
    return;
  }

  await comCarregamento(formMateria.botao, async () => {
    try {
      await store.adicionarMateria(dados);
      formMateria.limpar();
      formMateria.focar(); // permite cadastrar varias seguidas sem sair do teclado
    } catch (e) {
      formMateria.mostrarErro(e.message);
    }
  });
}

// ---------------------------------------------------------------
// ACOES DA LINHA
// ---------------------------------------------------------------

// Exclusao: anima a saida antes de confirmar no banco, e desfaz a animacao
// se o banco recusar.
async function removerMateria(id, linha) {
  linha.classList.add('saindo');
  idsRenderizados.delete(id);

  if (!reduzirMovimento()) await espera(280);

  try {
    await store.removerMateria(id);
    cacheLinhas.delete(id);
  } catch (e) {
    linha.classList.remove('saindo');
    idsRenderizados.add(id);
    avisarApp(e.message);
  }
}

function iniciarEdicao(materia) {
  editando = materia.id;
  linhaEdicao = null; // forca a montagem do no de edicao na proxima passada
  renderizar();
}

function cancelarEdicao() {
  editando = null;
  linhaEdicao = null;
  renderizar(); // a linha volta do cache, com os valores salvos
}

// Peso vazio cai no padrao em vez de virar erro: e o mesmo tratamento do
// cadastro, onde o campo tambem e opcional.
const PESO_PADRAO_EDICAO = 1;

async function confirmarEdicao(materia, valores) {
  const campos = {
    p1: valores.p1,
    p2: valores.p2,
    pf: valores.pf,
    peso: valores.peso === null || Number.isNaN(valores.peso)
      ? PESO_PADRAO_EDICAO
      : valores.peso,
  };

  const { valido, erros } = validarMateria({ ...materia, ...campos });
  if (!valido) {
    avisarApp(erros.join(' '));
    return;
  }

  editando = null;
  linhaEdicao = null;
  cacheLinhas.delete(materia.id);

  try {
    // store.editarMateria zera a media_ajustada sozinho quando uma nota muda:
    // as opcoes de arredondamento derivam da media calculada, e 8,9 nao e
    // opcao valida pra uma media que virou 7,2.
    await store.editarMateria(materia.id, campos);
  } catch (e) {
    avisarApp(e.message);
    renderizar();
  }
}

// Escolha do usuario num empate de arredondamento (x,x5). `valor` null volta
// a valer a media cheia devolvida pelo C.
async function ajustarMedia(id, valor) {
  try {
    await store.definirMediaAjustada(id, valor);
  } catch (e) {
    avisarApp(e.message);
  }
}

const acoesLinha = {
  aoRemover: removerMateria,
  aoEditar: iniciarEdicao,
  aoAjustar: ajustarMedia,
};

// ---------------------------------------------------------------
// ORDENACAO
// ---------------------------------------------------------------

function ordenarPeriodo(periodo, coluna) {
  const proxima = store.proximaOrdem(ordensPorPeriodo.get(periodo) ?? null, coluna);

  if (proxima) ordensPorPeriodo.set(periodo, proxima);
  else ordensPorPeriodo.delete(periodo); // volta pra alfabetica

  renderizar();
}

function ordenarConsolidado(coluna) {
  ordemConsolidada = store.proximaOrdem(ordemConsolidada, coluna);
  renderizar();
}

// ---------------------------------------------------------------
// CONTADOR DO CR
// ---------------------------------------------------------------

function animarCr(valor) {
  const node = $('valor-cr');
  const anel = $('anel-cr');

  const pct = valor === null ? 0 : Math.max(0, Math.min(100, (valor / 10) * 100));
  anel.style.setProperty('--pct', pct); // o CSS interpola isso via @property
  anel.setAttribute(
    'aria-label',
    valor === null ? 'CR geral indisponível' : `CR geral ${valor.toFixed(2)}`
  );

  if (valor === null) {
    node.textContent = '—';
    crAnterior = null;
    return;
  }

  const de = crAnterior;
  if (reduzirMovimento() || de === null || de === valor) {
    node.textContent = valor.toFixed(2);
    crAnterior = valor;
    return;
  }

  const inicio = performance.now();
  const duracao = 750;

  function passo(agora) {
    const t = Math.min(1, (agora - inicio) / duracao);
    const suave = 1 - Math.pow(1 - t, 3); // ease-out cubico
    node.textContent = (de + (valor - de) * suave).toFixed(2);
    if (t < 1) requestAnimationFrame(passo);
  }

  requestAnimationFrame(passo);
  crAnterior = valor;
}

// ---------------------------------------------------------------
// RECONCILIACAO
// ---------------------------------------------------------------

// Assinatura do que a linha DESENHA. Se nada mudou, o no que ja esta na tela
// e devolvido intacto: e isso que impede a animacao de entrada de tocar de
// novo (e o foco de se perder) a cada recalculo.
const assinaturaLinha = (m, mostrarPeriodo) =>
  [
    m.nome, m.peso, m.p1, m.p2, m.pf, m.periodo,
    m.mediafinal, m.mediaCheia, m.mediaAjustada, m.status,
    mostrarPeriodo ? 1 : 0,
    // separador: sem ele o nome "A" com peso 1 colidiria com o nome "A1"
  ].join('|');

function montarLinha(materia, opcoes) {
  // linha aberta em edicao: o no e criado uma vez e reaproveitado, senao cada
  // recalculo apagaria o que ja foi digitado
  if (materia.id !== null && materia.id === editando) {
    if (!linhaEdicao) {
      linhaEdicao = criarLinhaEdicao(materia, {
        mostrarPeriodo: opcoes.mostrarPeriodo,
        aoConfirmar: confirmarEdicao,
        aoCancelar: cancelarEdicao,
      });
    }
    return linhaEdicao;
  }

  const assinatura = assinaturaLinha(materia, opcoes.mostrarPeriodo);
  const cache = cacheLinhas.get(materia.id);
  if (cache && cache.assinatura === assinatura) return cache.node;

  const node = criarLinha(materia, opcoes);
  if (materia.id !== null) cacheLinhas.set(materia.id, { assinatura, node });
  return node;
}

// ---------------------------------------------------------------
// RENDER
// ---------------------------------------------------------------

function renderizarStats(resultado) {
  const painel = $('painel-stats');
  const stats = store.estatisticas(resultado);

  if (!stats) {
    painel.replaceChildren();
    return;
  }

  painel.replaceChildren(criarPainelEstatisticas(stats));

  // O painel inteiro acabou de ser recriado. As chaves e que decidem: o que
  // ja entrou nesta sessao aparece direto; numero que mudou interpola do
  // anterior. A ordem das chamadas vira a ordem do escalonamento.
  // a entrada das linhas acompanha a revelacao do cartao (uma vez por sessao)
  const cartaoGrafico = painel.querySelector('.cartao-grafico');
  revelar(cartaoGrafico, 'reveal:grafico', () => animarEntradaGrafico(cartaoGrafico));
  painel.querySelectorAll('.tile').forEach((tile, i) => revelar(tile, `reveal:kpi:${i}`));
  painel.querySelectorAll('.ranking').forEach((caixa, i) => revelar(caixa, `reveal:ranking:${i}`));
  animarContadores(painel);
}

// Secoes de periodo (ou o bloco consolidado): entrada unica por sessao e
// sentinelas do cabecalho fixo re-observadas, ja que os nos sao novos.
function prepararSecoes(secoes) {
  for (const { node, chave } of secoes) revelar(node, chave);
  observarCabecalhosFixos($('lista-periodos'));
}

function renderizar() {
  const estado = store.obterEstado();
  const visao = visaoAtual();

  atualizarNav(visao);
  $('carregando').hidden = !estado.carregando;

  if (estado.carregando || !estado.resultado) {
    $('lista-periodos').replaceChildren();
    $('painel-stats').replaceChildren();
    $('estado-vazio').hidden = true;
    return;
  }

  const materias = estado.resultado.materias;

  // ids que apareceram desde o ultimo render -- so esses animam a entrada
  const novos = cargaInicialFeita
    ? new Set(materias.map((m) => m.id).filter((id) => id !== null && !idsRenderizados.has(id)))
    : new Set();
  cargaInicialFeita = true;

  // Ordenar ou trocar de filtro reconstroi a tabela, e o botao clicado
  // desapareceria com o foco. A ancora data-foco devolve ele depois.
  const focoAntes = document.activeElement?.getAttribute?.('data-foco') ?? null;

  if (visao === 'consolidado') {
    // Sem divisao por periodo e sem filtro: quem quer o recorte por periodo
    // usa a visao principal, que ja e organizada assim.
    const bloco = materias.length === 0 ? null : criarBlocoConsolidado(
      store.ordenarMaterias(materias, ordemConsolidada), {
      ordem: ordemConsolidada,
      aoOrdenar: ordenarConsolidado,
      acoes: acoesLinha,
      novos,
      montarLinha,
    });

    $('lista-periodos').replaceChildren(...(bloco ? [bloco] : []));
    $('painel-stats').replaceChildren(); // o painel de estatisticas e da visao principal

    prepararSecoes(bloco ? [{ node: bloco, chave: 'reveal:consolidado' }] : []);
  } else {
    const grupos = store.agruparPorPeriodo(estado.resultado, ordensPorPeriodo);

    const secoes = grupos.map((grupo) => ({
      chave: `reveal:periodo:${grupo.periodo}`,
      node: criarPeriodo(grupo, {
        novos,
        ordem: ordensPorPeriodo.get(grupo.periodo) ?? null,
        aoOrdenar: (coluna) => ordenarPeriodo(grupo.periodo, coluna),
        acoes: acoesLinha,
        montarLinha,
      }),
    }));

    $('lista-periodos').replaceChildren(...secoes.map((s) => s.node));

    // painel antes das secoes: ele fica acima delas na pagina, e a ordem das
    // chamadas de revelar e a ordem do escalonamento
    renderizarStats(estado.resultado);
    prepararSecoes(secoes);
  }

  if (focoAntes && (!document.activeElement || document.activeElement === document.body)) {
    $('app').querySelector(`[data-foco="${CSS.escape(focoAntes)}"]`)?.focus();
  }

  idsRenderizados.clear();
  for (const m of materias) if (m.id !== null) idsRenderizados.add(m.id);

  const total = materias.length;
  $('contagem-materias').textContent = `${total} ${total === 1 ? 'matéria' : 'matérias'}`;
  $('estado-vazio').hidden = total > 0;

  animarCr(estado.resultado.crGeral);
}

// Efeitos de ponteiro: delegacao no #app (estavel) e imã so no botao
// principal (estatico no index.html). Liga/desliga sozinho conforme as preferencias.
iniciarPonteiro({
  raizApp: $('app'),
  elementosIma: [$('btnAbrirForm')],
});

// Interacao do grafico (hover, fixar periodo, teclado, toque): tambem por
// delegacao no #app, porque o cartao e recriado a cada nota salva.
iniciarGrafico($('app'));

// Tema claro/escuro: o inicial ja veio do script inline do index.html; aqui
// so o botao, a troca animada e o acompanhamento do sistema.
iniciarTema($('btnTema'));

store.inscrever(renderizar);
renderizar(); // marca a visao ativa na navegacao antes do primeiro carregamento
