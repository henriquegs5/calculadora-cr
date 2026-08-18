// Ponto de entrada minimo, sem estilo -- so pra validar que store.js + auth.js
// funcionam de ponta a ponta antes de investir tempo em layout de verdade.

import * as auth from './src/auth.js';
import * as store from './src/store.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------
// AUTENTICACAO
// ---------------------------------------------------------------

$('btnEntrar').onclick = async () => {
  try {
    await auth.entrar($('email').value, $('senha').value);
  } catch (e) {
    alert(e.message);
  }
};

$('btnCadastrar').onclick = async () => {
  try {
    await auth.cadastrar($('email').value, $('senha').value);
    alert('Cadastrado! Verifique seu email se a confirmacao estiver ativa, ou entre direto.');
  } catch (e) {
    alert(e.message);
  }
};

$('btnSair').onclick = () => auth.sair();

// alterna as secoes conforme o login muda, e carrega os dados quando logar
auth.aoMudarAuth(async (usuario) => {
  $('auth').hidden = !!usuario;
  $('app').hidden = !usuario;

  if (usuario) {
    try {
      await store.carregar();
    } catch (e) {
      alert(e.message);
    }
  }
});

// ---------------------------------------------------------------
// CADASTRO DE MATERIA
// ---------------------------------------------------------------

$('btnAdicionar').onclick = async () => {
  try {
    await store.adicionarMateria({
      nome: $('nome').value,
      peso: Number($('peso').value),
      periodo: Number($('periodo').value),
      p1: $('p1').value || null,
      p2: $('p2').value || null,
      pf: $('pf').value || null,
    });

    $('nome').value = '';
    $('p1').value = '';
    $('p2').value = '';
    $('pf').value = '';
  } catch (e) {
    alert(e.message);
  }
};

// ---------------------------------------------------------------
// RENDER (bem cru, so texto -- so pra ver que os dados chegam certos)
// ---------------------------------------------------------------

store.inscrever((estado) => {
  if (!estado.resultado) {
    $('saida').textContent = estado.carregando ? 'Carregando...' : 'Sem dados ainda.';
    return;
  }

  const grupos = store.agruparPorPeriodo(estado.resultado);

  const linhas = grupos.map((g) => {
    const materiasTexto = g.materias
      .map((m) => {
        const sit = store.situacao(m);
        const sitTexto = sit ? ` [${sit}]` : '';
        return `  - ${m.nome}: ${m.mediafinal ?? '—'} (${m.status})${sitTexto}`;
      })
      .join('\n');

    return `Período ${g.periodo} (CR: ${g.cr ?? '—'})\n${materiasTexto}`;
  });

  $('saida').textContent =
    `CR geral: ${estado.resultado.crGeral ?? '—'}\n\n` + linhas.join('\n\n');
});