// main.js
// Ponto de entrada: liga eventos, autenticacao e o store a interface.
// A construcao do DOM em si mora em src/render.js.
//
// Detalhe que importa: a lista e reconciliada por id em vez de recriada do
// zero visualmente. Sem isso, toda animacao de entrada tocaria de novo a cada
// mudanca e a tela inteira "piscaria" ao adicionar uma unica materia.

import * as auth from './src/auth.js';
import * as store from './src/store.js';
import { el, criarPeriodo } from './src/render.js';

const $ = (id) => document.getElementById(id);

const reduzirMovimento = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------
// AUTENTICACAO
// ---------------------------------------------------------------

function avisar(mensagem, tipo = 'erro') {
  const node = $('aviso-auth');
  node.textContent = mensagem;
  node.className = `aviso-auth ${tipo === 'erro' ? 'e-erro' : 'e-sucesso'}`;
  node.hidden = false;
}

const limparAviso = () => { $('aviso-auth').hidden = true; };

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
    idsRenderizados.clear();
    crAnterior = null;
    return;
  }

  try {
    await store.carregar();
  } catch (e) {
    avisar(e.message);
  }
});

// ---------------------------------------------------------------
// CADASTRO
// ---------------------------------------------------------------

$('form-nova-materia').addEventListener('submit', async (evento) => {
  evento.preventDefault();

  const dados = {
    nome: $('nome').value.trim(),
    peso: Number($('peso').value),
    periodo: Number($('periodo').value),
    p1: $('p1').value || null,
    p2: $('p2').value || null,
    pf: $('pf').value || null,
  };

  await comCarregamento($('btnAdicionar'), async () => {
    try {
      await store.adicionarMateria(dados);
      evento.target.reset();
      $('nome').focus(); // permite cadastrar varias seguidas sem sair do teclado
    } catch (e) {
      alert(e.message);
    }
  });
});

// ---------------------------------------------------------------
// EXCLUSAO -- anima a saida antes de confirmar no banco
// ---------------------------------------------------------------

async function removerMateria(id, linha) {
  linha.classList.add('saindo');
  idsRenderizados.delete(id);

  if (!reduzirMovimento()) await espera(280);

  try {
    await store.removerMateria(id);
  } catch (e) {
    linha.classList.remove('saindo');
    idsRenderizados.add(id);
    alert(e.message);
  }
}

// ---------------------------------------------------------------
// CONTADOR DO CR
// ---------------------------------------------------------------

let crAnterior = null;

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
// RENDER
// ---------------------------------------------------------------

const idsRenderizados = new Set();

function render(estado) {
  $('carregando').hidden = !estado.carregando;

  if (estado.carregando || !estado.resultado) {
    $('lista-periodos').replaceChildren();
    $('estado-vazio').hidden = true;
    return;
  }

  const materias = estado.resultado.materias;

  // ids que apareceram desde o ultimo render -- so esses animam a entrada
  const novos = new Set(
    materias.map((m) => m.id).filter((id) => id !== null && !idsRenderizados.has(id))
  );

  const grupos = store.agruparPorPeriodo(estado.resultado);

  $('lista-periodos').replaceChildren(
    ...grupos.map((grupo, indice) =>
      criarPeriodo(grupo, { indice, novos, aoRemover: removerMateria })
    )
  );

  idsRenderizados.clear();
  for (const m of materias) if (m.id !== null) idsRenderizados.add(m.id);

  const total = materias.length;
  $('contagem-materias').textContent = `${total} ${total === 1 ? 'matéria' : 'matérias'}`;
  $('estado-vazio').hidden = total > 0;

  animarCr(estado.resultado.crGeral);
}

store.inscrever(render);