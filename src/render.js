// render.js
// Construcao do DOM. Modulo puro: nao conhece Supabase, nao conhece wasm,
// nao guarda estado. Recebe dados e callbacks, devolve elementos.
//
// Tudo aqui usa createElement/textContent em vez de innerHTML: o nome da
// materia vem do usuario, e concatenar isso numa string de HTML executaria
// qualquer tag que ele digitasse. Os icones sao montados no ns do SVG, entao
// nem eles precisam de innerHTML.

import {
  situacao,
  pfHabilitada,
  ehEmpate,
  opcoesArredondamento,
  paraNumero,
  paraTexto,
  paraTextoEnxuto,
  textoDecimal,
  PARCIAL_DISPENSA_PF,
  STATUS,
} from './formato.js';
import { NOME_MAX } from './validacao.js';
// O grafico de evolucao mora em grafico.js (construcao + interacao delegada).
// Importacao circular segura: grafico.js usa el/svg/fmt daqui so dentro de funcoes.
import { criarCartaoGrafico } from './grafico.js';

const NS_SVG = 'http://www.w3.org/2000/svg';

const ROTULO_STATUS = {
  [STATUS.SEM_NOTAS]: 'sem notas',
  [STATUS.PARCIAL]: 'parcial',
  [STATUS.AGUARDANDO_PF]: 'aguardando PF',
};

const MOTIVO_PF = `A PF só entra quando a média parcial fica abaixo de ${PARCIAL_DISPENSA_PF}.`;

const CAMPOS_NOTA = ['p1', 'p2', 'pf'];

// ---------------------------------------------------------------
// PRIMITIVAS
// ---------------------------------------------------------------

export function el(tag, { classe, texto, attrs, filhos } = {}) {
  const node = document.createElement(tag);
  if (classe) node.className = classe;
  if (texto !== undefined) node.textContent = texto;
  if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (filhos) node.append(...filhos.filter(Boolean));
  return node;
}

// SVG precisa de createElementNS: createElement produziria um elemento HTML
// com o mesmo nome, que o browser nao desenha.
export function svg(tag, attrs = {}) {
  const node = document.createElementNS(NS_SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

const CAMINHO_ICONE = {
  x: 'M18 6 6 18M6 6l12 12',
  lapis: 'M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z',
  check: 'M20 6 9 17l-5-5',
  cima: 'M12 19V5M5 12l7-7 7 7',
  baixo: 'M12 5v14M19 12l-7 7-7-7',
  mais: 'M12 5v14M5 12h14',
};

function icone(nome, tamanho = 15) {
  const node = svg('svg', {
    width: tamanho,
    height: tamanho,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  node.append(svg('path', { d: CAMINHO_ICONE[nome] }));
  return node;
}

export function botaoIcone(nomeIcone, classe, rotulo, aoClicar) {
  const botao = el('button', {
    classe,
    attrs: { type: 'button', 'aria-label': rotulo, title: rotulo },
  });
  botao.append(icone(nomeIcone));
  botao.addEventListener('click', aoClicar);
  return botao;
}

// CR sempre com 2 casas: o arredondamento pra 1 casa vale so pra media de materia.
export const fmt = (n, casas = 2) => (paraNumero(n) === null ? '—' : paraTexto(n, casas));

// ---------------------------------------------------------------
// CAMPOS NUMERICOS
// ---------------------------------------------------------------

// Estados intermediarios validos de uma nota: vazio, "8", "8,", "8,5", "8,55",
// "10", "10,0", "10,00". A faixa 0-10 e o limite de 2 decimais estao embutidos
// no proprio padrao, entao nao existe momento em que o campo contem valor fora
// da faixa.
const NOTA_PARCIAL = /^(?:10(?:[.,]0{0,2})?|\d(?:[.,]\d{0,2})?)?$/;
const INTEIRO_PARCIAL = /^\d{0,2}$/;

// Bloqueia caractere invalido ANTES de ele entrar no DOM. `beforeinput` cobre
// digitacao, colagem (inputType 'insertFromPaste'), drop e composicao de IME num
// unico ponto. Teclas de controle (backspace, setas, tab) nao disparam insercao,
// entao continuam funcionando sem tratamento especial.
function aplicarGuarda(input, padrao) {
  input.addEventListener('beforeinput', (evento) => {
    if (!evento.inputType.startsWith('insert')) return; // delete, undo e redo passam

    const inserido = evento.data ?? evento.dataTransfer?.getData('text/plain') ?? '';
    const atual = input.value;
    const inicio = input.selectionStart ?? atual.length;
    const fim = input.selectionEnd ?? atual.length;

    const proximo = atual.slice(0, inicio) + inserido + atual.slice(fim);
    if (!padrao.test(proximo)) evento.preventDefault();
  });
}

// type="text" e nao "number": o campo numerico nativo traz setas de incremento
// (e as unicas setas da interface sao as de arredondamento) e ignora o
// separador decimal do teclado brasileiro.
function campoTexto({ classe, rotulo, valor, padrao, tamanho }) {
  const input = el('input', {
    classe,
    attrs: {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': rotulo,
      placeholder: rotulo,
      title: rotulo,
      'data-rotulo': rotulo,
      maxlength: tamanho,
    },
  });
  input.value = valor ?? '';
  aplicarGuarda(input, padrao);
  return input;
}

export function campoPeso(valor) {
  return campoTexto({
    classe: 'entrada-nota entrada-peso',
    rotulo: 'Peso',
    valor: valor === null || valor === undefined ? '' : String(valor),
    padrao: INTEIRO_PARCIAL,
    tamanho: 2,
  });
}

export function campoPeriodo(valor) {
  return campoTexto({
    classe: 'entrada-nota',
    rotulo: 'Período',
    valor: valor === null || valor === undefined ? '' : String(valor),
    padrao: INTEIRO_PARCIAL,
    tamanho: 2,
  });
}

// Grupo P1/P2/PF com a regra da PF condicional e a memoria da PF.
//
// A memoria e estado efemero de interface e nunca vai pro banco: se a parcial
// sobe pra 7 ou mais a PF perde sentido, o campo esvazia e desabilita, e o valor
// fica guardado aqui; se a parcial cai de novo, ele volta. Salvar com a parcial
// alta grava pf = NULL e descarta o guardado (o campo esta vazio, entao ler()
// devolve null sozinho).
export function criarCamposNotas(valores = {}, { aoMudar } = {}) {
  const campos = {};

  for (const nome of CAMPOS_NOTA) {
    campos[nome] = campoTexto({
      classe: 'entrada-nota',
      rotulo: nome.toUpperCase(),
      valor: paraTextoEnxuto(valores[nome] ?? null),
      padrao: NOTA_PARCIAL,
      tamanho: 5,
    });
  }

  let pfGuardada = null;

  function sincronizarPf() {
    const habilitada = pfHabilitada(paraNumero(campos.p1.value), paraNumero(campos.p2.value));

    if (habilitada) {
      campos.pf.disabled = false;
      campos.pf.title = 'PF';
      campos.pf.removeAttribute('aria-describedby');

      if (pfGuardada !== null) {
        campos.pf.value = pfGuardada;
        pfGuardada = null;
      }
      return;
    }

    if (campos.pf.value !== '') {
      pfGuardada = campos.pf.value;
      campos.pf.value = '';
    }
    campos.pf.disabled = true;
    campos.pf.title = MOTIVO_PF;
  }

  const reagir = () => {
    sincronizarPf();
    aoMudar?.();
  };

  campos.p1.addEventListener('input', reagir);
  campos.p2.addEventListener('input', reagir);
  campos.pf.addEventListener('input', () => aoMudar?.());

  sincronizarPf();

  return {
    campos,
    nodes: CAMPOS_NOTA.map((nome) => campos[nome]),
    // PF desabilitada sempre le como null: e assim que o "grava pf = NULL"
    // acontece sem ninguem precisar lembrar dele na hora de salvar.
    ler: () => ({
      p1: paraNumero(campos.p1.value),
      p2: paraNumero(campos.p2.value),
      pf: campos.pf.disabled ? null : paraNumero(campos.pf.value),
    }),
    // Usado pelo formulario de criacao ao cadastrar varias materias seguidas:
    // esvaziar os campos exige reavaliar a PF (com P1/P2 vazias ela desabilita)
    // e descartar a memoria, que era da materia anterior.
    limpar: () => {
      for (const nome of CAMPOS_NOTA) campos[nome].value = '';
      pfGuardada = null;
      sincronizarPf();
    },
  };
}

// ---------------------------------------------------------------
// FORMULARIO DE CRIACAO
// ---------------------------------------------------------------

// O painel de criacao e montado aqui, e nao escrito no HTML, pra reaproveitar a
// guarda de digitacao e a regra da PF condicional -- as mesmas da edicao
// inline. Duas implementacoes da mesma regra sairiam de sincronia.
//
// So `nome` e `periodo` sao obrigatorios; o asterisco no rotulo marca isso.
function campoRotulado(rotulo, node, obrigatorio = false) {
  return el('label', {
    classe: 'campo-form',
    filhos: [
      el('span', {
        classe: 'campo-form-rotulo',
        filhos: [
          el('span', { texto: rotulo }),
          obrigatorio
            ? el('span', {
                classe: 'marca-obrigatorio',
                texto: '*',
                attrs: { 'aria-hidden': 'true' },
              })
            : null,
        ],
      }),
      node,
    ],
  });
}

export function criarFormularioMateria({ aoSubmeter, aoCancelar } = {}) {
  const form = el('form', { classe: 'form-materia' });
  form.noValidate = true; // a validacao de verdade mora em validacao.js

  const nome = el('input', {
    classe: 'entrada-texto',
    attrs: {
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: NOME_MAX,
      placeholder: 'Cálculo I',
      'aria-required': 'true',
    },
  });

  const periodo = campoPeriodo(null);
  periodo.setAttribute('aria-required', 'true');
  periodo.setAttribute('placeholder', '1');

  const peso = campoPeso(null);
  const notas = criarCamposNotas();

  const grade = el('div', {
    classe: 'grade-form',
    filhos: [
      campoRotulado('nome', nome, true),
      campoRotulado('período', periodo, true),
      campoRotulado('peso', peso),
      campoRotulado('P1', notas.campos.p1),
      campoRotulado('P2', notas.campos.p2),
      campoRotulado('PF', notas.campos.pf),
    ],
  });

  const aviso = el('p', { classe: 'aviso-form', attrs: { role: 'alert' } });
  aviso.hidden = true;

  const botao = el('button', {
    classe: 'botao botao-primario',
    texto: 'Adicionar',
    attrs: { type: 'submit' },
  });

  const cancelar = el('button', {
    classe: 'botao botao-texto',
    texto: 'Cancelar',
    attrs: { type: 'button' },
  });
  cancelar.addEventListener('click', () => aoCancelar?.());

  form.append(grade, aviso, el('div', { classe: 'form-acoes', filhos: [botao, cancelar] }));

  const ler = () => ({
    nome: nome.value.trim(),
    periodo: paraNumero(periodo.value),
    peso: paraNumero(peso.value),
    ...notas.ler(),
  });

  form.addEventListener('submit', (evento) => {
    evento.preventDefault();
    aoSubmeter?.(ler());
  });

  // Escape fecha o painel: ele abre por um botao e nao ha modal prendendo o
  // foco, entao a saida pelo teclado precisa existir.
  form.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') {
      evento.preventDefault();
      aoCancelar?.();
    }
  });

  return {
    form,
    botao,
    ler,
    focar: () => nome.focus(),
    limpar: () => {
      nome.value = '';
      periodo.value = '';
      peso.value = '';
      notas.limpar();
      aviso.hidden = true;
    },
    mostrarErro: (mensagem) => {
      aviso.textContent = mensagem ?? '';
      aviso.hidden = !mensagem;
    },
  };
}

// ---------------------------------------------------------------
// CELULA DA MEDIA  (arredondamento com empate)
// ---------------------------------------------------------------

// Empate: a media caiu em x,x5 e o arredondamento pra 1 casa nao tem resposta
// unica, entao quem escolhe e o usuario. Tres estados: piso, valor cheio, teto.
// Estas sao as unicas setas da interface -- o indicador de ordenacao usa
// triangulo justamente pra nao competir com elas.
function criarAjusteMedia(materia, aoAjustar) {
  const { piso, cheio, teto } = opcoesArredondamento(materia.mediaCheia);
  const escala = [piso, cheio, teto];

  const emCentavos = (v) => Math.round(v * 100);
  const salvo = materia.mediaAjustada === null ? -1 : emCentavos(materia.mediaAjustada);
  const posicao = salvo === -1 ? 1 : Math.max(0, escala.findIndex((v) => emCentavos(v) === salvo));

  const caixa = el('span', { classe: 'ajuste-media' });

  const seta = (passo, nomeIcone, verbo) => {
    const destino = posicao + passo;
    const foraDaEscala = destino < 0 || destino > 2;

    // a posicao do meio e o valor cheio, que equivale a nenhuma escolha salva
    const valor = destino === 1 ? null : escala[destino];
    const alvo = foraDaEscala ? '' : ` para ${textoDecimal(escala[destino])}`;

    const botao = el('button', {
      classe: 'btn-seta',
      attrs: {
        type: 'button',
        'aria-label': `Arredondar ${materia.nome} ${verbo}${alvo}`,
        title: foraDaEscala ? `Já está no limite ${verbo}` : `Arredondar ${verbo}${alvo}`,
      },
    });
    botao.append(icone(nomeIcone, 12));

    if (foraDaEscala) botao.disabled = true;
    else botao.addEventListener('click', () => aoAjustar(materia.id, valor));

    return botao;
  };

  caixa.append(seta(1, 'cima', 'para cima'), seta(-1, 'baixo', 'para baixo'));
  return caixa;
}

function criarCelulaMedia(materia, { aoAjustar } = {}) {
  const caixa = el('span', { classe: 'celula-media', attrs: { role: 'cell' } });

  const ajustada = materia.mediaAjustada !== null && materia.mediaAjustada !== undefined;

  const valor = el('span', {
    classe: `materia-media${materia.mediafinal === null ? ' vazia' : ''}`,
    texto: textoDecimal(materia.mediafinal),
    attrs: {
      title: ajustada
        ? `Média arredondada. Valor calculado: ${textoDecimal(materia.mediaCheia)}`
        : 'Média final',
    },
  });
  caixa.append(valor);

  // marca discreta de "esse numero foi escolhido, nao so calculado"
  if (ajustada) {
    caixa.append(
      el('span', {
        classe: 'marca-ajuste',
        attrs: {
          title: `Média calculada: ${textoDecimal(materia.mediaCheia)}`,
          'aria-label': `média ajustada, valor calculado ${textoDecimal(materia.mediaCheia)}`,
          role: 'img',
        },
      })
    );
  }

  if (aoAjustar && materia.id !== null && ehEmpate(materia.mediaCheia)) {
    caixa.append(criarAjusteMedia(materia, aoAjustar));
  }

  return caixa;
}

// ---------------------------------------------------------------
// LINHA DE MATERIA
// ---------------------------------------------------------------

function classeSelo(materia) {
  if (materia.status !== STATUS.FINAL) return 'selo-pendente';
  return situacao(materia) === 'REPROVADO' ? 'selo-reprovado' : 'selo-aprovado';
}

function textoSelo(materia) {
  if (materia.status !== STATUS.FINAL) return ROTULO_STATUS[materia.status] ?? materia.status;
  return situacao(materia) === 'REPROVADO' ? 'reprovado' : 'aprovado';
}

// `acoes` traz aoRemover(id, linha), aoEditar(materia, linha) e aoAjustar(id, valor);
// cada um e opcional e, sem ele, o controle correspondente nao aparece.
export function criarLinha(materia, { ehNova = false, mostrarPeriodo = false, acoes = {} } = {}) {
  const { aoRemover, aoEditar, aoAjustar } = acoes;

  const linha = el('div', { classe: 'materia-linha', attrs: { role: 'row' } });

  if (ehNova) {
    linha.classList.add('recem-adicionada');
    // A linha e reaproveitada entre renderizacoes (reconciliacao por id). Sem
    // tirar a classe depois que o destaque toca, uma reinsercao no DOM faria
    // ele tocar de novo -- a materia pareceria nova a cada update.
    linha.addEventListener('animationend', (evento) => {
      if (evento.animationName === 'destacar') linha.classList.remove('recem-adicionada');
    });
  }

  if (mostrarPeriodo) {
    linha.append(
      el('span', {
        classe: 'materia-periodo',
        texto: String(materia.periodo),
        attrs: { role: 'cell', 'data-rotulo': 'Período' },
      })
    );
  }

  linha.append(
    el('span', {
      classe: 'materia-nome',
      texto: materia.nome,
      attrs: { role: 'rowheader', title: `${materia.nome} · peso ${materia.peso}` },
    })
  );

  // no desktop este agrupador some via display:contents e os spans participam
  // direto da grade; role=none mantem as celulas ligadas a linha na arvore
  // de acessibilidade nos dois casos
  const notas = el('div', { classe: 'grupo-notas', attrs: { role: 'none' } });
  for (const campo of CAMPOS_NOTA) {
    const valor = materia[campo];
    notas.append(
      el('span', {
        classe: `materia-nota${valor === null ? ' vazia' : ''}`,
        texto: textoDecimal(valor),
        // data-rotulo vira prefixo visivel no mobile, onde a grade de
        // colunas some e o numero sozinho perderia o significado
        attrs: { role: 'cell', 'data-rotulo': campo.toUpperCase(), title: campo.toUpperCase() },
      })
    );
  }
  linha.append(notas);

  linha.append(criarCelulaMedia(materia, { aoAjustar }));

  linha.append(
    el('span', {
      classe: `selo ${classeSelo(materia)}`,
      texto: textoSelo(materia),
      attrs: { role: 'cell' },
    })
  );

  const acoesCaixa = el('span', { classe: 'materia-acoes', attrs: { role: 'cell' } });

  if (aoEditar && materia.id !== null) {
    acoesCaixa.append(
      botaoIcone('lapis', 'btn-linha btn-editar', `Editar ${materia.nome}`, () =>
        aoEditar(materia, linha)
      )
    );
  }

  if (aoRemover && materia.id !== null) {
    acoesCaixa.append(
      botaoIcone('x', 'btn-linha btn-remover', `Remover ${materia.nome}`, () =>
        aoRemover(materia.id, linha)
      )
    );
  }

  linha.append(acoesCaixa);

  return linha;
}

// Linha virada em campos, sem modal. nome e periodo aparecem como texto: os
// dois sao imutaveis depois da criacao. O peso, ao contrario, existe SO aqui --
// na linha normal ele nao ocupa coluna, mora no title do nome.
export function criarLinhaEdicao(materia, { mostrarPeriodo = false, aoConfirmar, aoCancelar }) {
  const linha = el('div', { classe: 'materia-linha editando', attrs: { role: 'row' } });

  const notas = criarCamposNotas(materia);
  const peso = campoPeso(materia.peso);

  const salvar = () => aoConfirmar(materia, { ...notas.ler(), peso: paraNumero(peso.value) });

  linha.append(
    el('span', {
      classe: 'materia-nome',
      texto: mostrarPeriodo ? `${materia.nome} · ${materia.periodo}º` : materia.nome,
      attrs: { role: 'rowheader' },
    })
  );

  const grupo = el('div', { classe: 'grupo-edicao', attrs: { role: 'none' } });

  for (const [campo, node] of [
    ['P1', notas.campos.p1],
    ['P2', notas.campos.p2],
    ['PF', notas.campos.pf],
    ['peso', peso],
  ]) {
    grupo.append(
      el('label', {
        classe: 'campo-inline',
        attrs: { role: 'cell' },
        filhos: [el('span', { classe: 'campo-inline-rotulo', texto: campo }), node],
      })
    );
  }
  linha.append(grupo);

  const acoes = el('span', { classe: 'materia-acoes', attrs: { role: 'cell' } });
  acoes.append(
    botaoIcone('check', 'btn-linha btn-confirmar', `Salvar ${materia.nome}`, salvar),
    botaoIcone('x', 'btn-linha btn-cancelar', 'Cancelar edição', () => aoCancelar(materia, linha))
  );
  linha.append(acoes);

  // Enter salva e Escape cancela: numa linha que virou formulario, obrigar o
  // mouse pro botao de confirmar seria mais lento que digitar.
  linha.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') {
      evento.preventDefault();
      salvar();
    }
    if (evento.key === 'Escape') {
      evento.preventDefault();
      aoCancelar(materia, linha);
    }
  });

  // foca o primeiro campo vazio, ou a P1 se todos tiverem valor
  const primeiroVazio =
    notas.nodes.find((n) => !n.disabled && n.value === '') ?? notas.campos.p1;
  requestAnimationFrame(() => primeiroVazio.focus());

  return linha;
}

// ---------------------------------------------------------------
// CABECALHO DE COLUNAS  (ordenacao)
// ---------------------------------------------------------------

const ROTULO_COLUNA = { p1: 'P1', p2: 'P2', pf: 'PF', media: 'média' };
const ARIA_ORDEM = { desc: 'descending', asc: 'ascending' };

// O indicador e um triangulo, nao uma seta: as setas da interface sao os
// controles de arredondamento da media, e ter os dois glifos na mesma linha
// convidaria a clicar no errado.
const TRIANGULO = { desc: '▾', asc: '▴' };

function criarColunaOrdenavel(coluna, ordem, aoOrdenar, escopo) {
  const ativa = ordem?.coluna === coluna;
  const direcao = ativa ? ordem.direcao : null;

  const cabecalho = el('span', {
    classe: 'col-rotulo col-ordenavel',
    attrs: { role: 'columnheader', 'aria-sort': direcao ? ARIA_ORDEM[direcao] : 'none' },
  });

  const botao = el('button', {
    classe: `btn-ordenar${ativa ? ' ativa' : ''}`,
    // data-foco: ancora estavel pra devolver o foco a este mesmo botao depois
    // que o clique reconstruir a tabela
    attrs: { type: 'button', 'data-foco': `ordenar:${escopo}:${coluna}` },
    filhos: [
      el('span', { texto: ROTULO_COLUNA[coluna] }),
      el('span', {
        classe: 'indicador-ordem',
        texto: direcao ? TRIANGULO[direcao] : '',
        attrs: { 'aria-hidden': 'true' },
      }),
    ],
  });

  const proximo =
    direcao === 'desc' ? 'crescente' : direcao === 'asc' ? 'alfabética' : 'decrescente';
  botao.setAttribute('aria-label', `Ordenar por ${ROTULO_COLUNA[coluna]}, ${proximo}`);
  botao.addEventListener('click', () => aoOrdenar(coluna));

  cabecalho.append(botao);
  return cabecalho;
}

function criarCabecalhoColunas({ ordem, aoOrdenar, mostrarPeriodo, escopo }) {
  const linha = el('div', { classe: 'materia-cabecalho', attrs: { role: 'row' } });

  if (mostrarPeriodo) {
    linha.append(
      el('span', { classe: 'col-rotulo', texto: 'per.', attrs: { role: 'columnheader' } })
    );
  }

  linha.append(el('span', { classe: 'col-rotulo', attrs: { role: 'columnheader' }, texto: 'matéria' }));

  const grupo = el('div', { classe: 'grupo-notas', attrs: { role: 'none' } });
  for (const coluna of ['p1', 'p2', 'pf']) {
    grupo.append(criarColunaOrdenavel(coluna, ordem, aoOrdenar, escopo));
  }
  linha.append(grupo);

  linha.append(criarColunaOrdenavel('media', ordem, aoOrdenar, escopo));
  linha.append(el('span', { classe: 'col-rotulo', attrs: { role: 'columnheader' }, texto: 'situação' }));
  linha.append(el('span', { attrs: { role: 'columnheader', 'aria-label': 'ações' } }));

  return linha;
}

// ---------------------------------------------------------------
// PERIODO  e  BLOCO CONSOLIDADO
// ---------------------------------------------------------------

// `montarLinha` existe pra reconciliacao: quem chama pode devolver o no que ja
// esta na tela quando a materia nao mudou, em vez de um recem-criado. Recriar
// tudo faria as animacoes de entrada tocarem de novo a cada update.
function criarTabela(materias, opcoes) {
  const {
    rotulo,
    ordem,
    aoOrdenar,
    mostrarPeriodo = false,
    novos = new Set(),
    acoes,
    escopo = 'geral',
    montarLinha,
  } = opcoes;

  const tabela = el('div', {
    classe: `materia-tabela${mostrarPeriodo ? ' com-periodo' : ''}`,
    attrs: { role: 'table', 'aria-label': rotulo },
  });

  tabela.append(criarCabecalhoColunas({ ordem, aoOrdenar, mostrarPeriodo, escopo }));

  for (const materia of materias) {
    const opcoesLinha = { ehNova: novos.has(materia.id), mostrarPeriodo, acoes };
    tabela.append(
      montarLinha ? montarLinha(materia, opcoesLinha) : criarLinha(materia, opcoesLinha)
    );
  }

  return tabela;
}

// Sentinela de 1px logo acima do cabecalho fixo: motion/fixo.js observa ele
// pra saber quando o cabecalho grudou no topo.
const sentinelaFixo = () => el('div', { classe: 'sentinela-fixo', attrs: { 'aria-hidden': 'true' } });

// A entrada da secao (revelar ao rolar, uma vez por sessao) e decidida por
// main.js + motion/revelar.js, nao aqui: este modulo nao guarda estado.
export function criarPeriodo(grupo, { novos, ordem, aoOrdenar, acoes, montarLinha } = {}) {
  const secao = el('div', { classe: 'periodo' });
  secao.append(sentinelaFixo());

  const cabecalho = el('div', { classe: 'periodo-cabecalho' });
  cabecalho.append(el('p', { classe: 'periodo-titulo', texto: `Período ${grupo.periodo}` }));

  const crs = el('div', { classe: 'periodo-crs' });

  const cr = el('span', { classe: 'periodo-cr', texto: 'CR do período: ' });
  cr.append(el('strong', { texto: fmt(grupo.cr) }));
  crs.append(cr);

  const acumulado = el('span', { classe: 'periodo-cr', texto: 'acumulado: ' });
  acumulado.append(el('strong', { texto: fmt(grupo.crAcumulado) }));
  crs.append(acumulado);

  cabecalho.append(crs);
  secao.append(cabecalho);

  secao.append(
    criarTabela(grupo.materias, {
      rotulo: `Matérias do período ${grupo.periodo}`,
      ordem,
      aoOrdenar,
      novos,
      acoes,
      escopo: String(grupo.periodo),
      montarLinha,
    })
  );

  return secao;
}

// Visao consolidada: um bloco unico, sem divisao por periodo e sem filtro --
// quem quer o recorte por periodo usa a visao principal, que ja e organizada
// assim. A coluna de periodo aparece porque o agrupamento se perde aqui.
export function criarBlocoConsolidado(materias, { ordem, aoOrdenar, acoes, novos, montarLinha } = {}) {
  const secao = el('div', { classe: 'periodo' });
  secao.append(sentinelaFixo());

  const cabecalho = el('div', { classe: 'periodo-cabecalho' });
  cabecalho.append(el('p', { classe: 'periodo-titulo', texto: 'Todas as matérias' }));
  cabecalho.append(
    el('span', {
      classe: 'periodo-cr',
      texto: `${materias.length} ${materias.length === 1 ? 'matéria' : 'matérias'}`,
    })
  );
  secao.append(cabecalho);

  secao.append(
    criarTabela(materias, {
      rotulo: 'Todas as matérias',
      ordem,
      aoOrdenar,
      mostrarPeriodo: true,
      novos,
      acoes,
      escopo: 'consolidado',
      montarLinha,
    })
  );

  return secao;
}

// ---------------------------------------------------------------
// PAINEL DE ESTATISTICAS
// ---------------------------------------------------------------

// `contador` ({ chave, valor, formato }) marca o numero pra motion/contar.js:
// render so declara o que pode animar; quem decide se anima e o modulo de
// movimento. data-tilt/data-realce entram na delegacao de motion/ponteiro.js.
function criarTile(rotulo, valor, extra, contador = null) {
  const numero = el('p', { classe: 'tile-valor', texto: valor });
  if (contador) {
    numero.dataset.contar = contador.chave;
    numero.dataset.valor = String(contador.valor);
    numero.dataset.formato = contador.formato ?? 'inteiro';
  }

  return el('div', {
    classe: 'tile',
    attrs: { 'data-tilt': '', 'data-realce': '' },
    filhos: [el('p', { classe: 'tile-rotulo', texto: rotulo }), numero, extra],
  });
}

function criarResumo(stats) {
  const caixa = el('div', { classe: 'grade-tiles' });

  const inteiro = (chave, valor) => ({ chave, valor });

  caixa.append(
    criarTile('Matérias', String(stats.totalMaterias), null, inteiro('materias', stats.totalMaterias)),
    criarTile('Concluídas', String(stats.concluidas), null, inteiro('concluidas', stats.concluidas)),
    criarTile('Aprovadas sem PF', String(stats.aprovadasSemPf), null, inteiro('aprovadas-sem-pf', stats.aprovadasSemPf)),
    criarTile('Pendentes', String(stats.pendentes), null, inteiro('pendentes', stats.pendentes))
  );

  const variacao = stats.variacaoCr;
  const sinal = variacao === null ? '' : variacao > 0 ? '+' : variacao < 0 ? '−' : '';
  const direcao = variacao === null ? 'neutro' : variacao > 0 ? 'sobe' : variacao < 0 ? 'desce' : 'neutro';

  caixa.append(
    criarTile(
      'Variação do CR',
      variacao === null ? '—' : `${sinal}${paraTexto(Math.abs(variacao), 2)}`,
      el('p', {
        classe: `tile-delta ${direcao}`,
        texto:
          variacao === null
            ? 'precisa de dois períodos'
            : `período ${stats.periodoAtual} vs ${stats.periodoAnterior}`,
      }),
      variacao === null ? null : { chave: 'variacao-cr', valor: variacao, formato: 'variacao' }
    )
  );

  return caixa;
}

function criarRanking(titulo, itens, montarLinha) {
  const caixa = el('section', { classe: 'ranking' });
  caixa.append(el('h3', { classe: 'bloco-titulo', texto: titulo }));

  if (itens.length === 0) {
    caixa.append(el('p', { classe: 'ranking-vazio', texto: 'Sem dados ainda.' }));
    return caixa;
  }

  const lista = el('ol', { classe: 'ranking-lista' });
  itens.forEach((item, i) => lista.append(montarLinha(item, i)));
  caixa.append(lista);

  return caixa;
}

function linhaRankingMateria(materia) {
  const nome = el('span', { classe: 'ranking-nome', texto: materia.nome });

  // uma materia com so a P1 = 10 lidera o ranking sem ter terminado; sem esta
  // marca a leitura seria "melhor media do curso"
  const marca = materia.provisoria
    ? el('span', {
        classe: 'selo selo-pendente selo-mini',
        texto: 'parcial',
        attrs: { title: 'Nota ainda em andamento' },
      })
    : null;

  return el('li', {
    classe: 'ranking-item',
    filhos: [
      el('span', { classe: 'ranking-corpo', filhos: [nome, marca] }),
      el('span', { classe: 'ranking-valor', texto: textoDecimal(materia.mediafinal) }),
    ],
  });
}

function linhaRankingPeriodo(ponto) {
  return el('li', {
    classe: 'ranking-item',
    filhos: [
      el('span', { classe: 'ranking-corpo', filhos: [
        el('span', { classe: 'ranking-nome', texto: `Período ${ponto.periodo}` }),
      ] }),
      el('span', { classe: 'ranking-valor', texto: fmt(ponto.cr) }),
    ],
  });
}

export function criarPainelEstatisticas(stats) {
  const painel = el('section', {
    classe: 'painel-stats',
    attrs: { 'aria-label': 'Estatísticas do boletim' },
  });

  painel.append(criarCartaoGrafico(stats.serie));

  painel.append(criarResumo(stats));

  painel.append(
    el('div', {
      classe: 'grade-rankings',
      filhos: [
        criarRanking('Melhores médias', stats.melhoresMedias, linhaRankingMateria),
        criarRanking('Melhores períodos', stats.melhoresPeriodos, linhaRankingPeriodo),
      ],
    })
  );

  return painel;
}
