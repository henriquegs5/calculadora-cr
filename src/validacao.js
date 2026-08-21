// Primeira linha de defesa. O C confia no que recebe: ele valida formato de string,
// mas nao valida se uma nota faz sentido (ex: nota 50 passaria batido).

import { paraNumero } from './formato.js';

export const NOTA_MIN = 0;
export const NOTA_MAX = 10;
export const PERIODO_MAX = 19; // o C usa MAX_PERIODOS 20, entao o indice valido vai ate 19
export const NOME_MAX = 99;    // o campo nome[100] do C, menos o terminador

// Valida um numero opcional dentro de uma faixa.
// Devolve mensagem de erro ou null se estiver tudo certo.
function validaFaixa(valor, rotulo) {
  const n = paraNumero(valor);
  if (n === null) return null; // vazio e permitido

  if (Number.isNaN(n)) return `${rotulo} precisa ser um numero.`;
  if (n < NOTA_MIN || n > NOTA_MAX) {
    return `${rotulo} precisa estar entre ${NOTA_MIN} e ${NOTA_MAX}.`;
  }
  return null;
}

// Valida uma materia inteira. Devolve { valido, erros: [...] }.
export function validarMateria(materia) {
  const erros = [];

  const nome = (materia.nome ?? '').trim();

  if (!nome) {
    erros.push('Nome da materia e obrigatorio.');
  }

  // o formato de string usa virgula como separador e quebra de linha como fim
  // de registro, entao qualquer um dos dois no nome quebraria o parsing do C
  if (/[,\n\r]/.test(materia.nome ?? '')) {
    erros.push('Nome da materia nao pode conter virgula nem quebra de linha.');
  }

  if (nome.length > NOME_MAX) {
    erros.push(`Nome da materia nao pode passar de ${NOME_MAX} caracteres.`);
  }

  // peso e opcional no cadastro (so nome e periodo sao obrigatorios); quando
  // vem vazio, formato.js assume PESO_PADRAO na hora de falar com o C.
  const peso = paraNumero(materia.peso);
  if (peso !== null && (Number.isNaN(peso) || !Number.isInteger(peso) || peso <= 0)) {
    erros.push('Peso precisa ser um numero inteiro maior que zero.');
  }

  const periodo = paraNumero(materia.periodo);
  if (periodo === null) {
    erros.push('Periodo e obrigatorio.');
  } else if (
    Number.isNaN(periodo) ||
    !Number.isInteger(periodo) ||
    periodo < 0 ||
    periodo > PERIODO_MAX
  ) {
    erros.push(`Periodo precisa ser um inteiro entre 0 e ${PERIODO_MAX}.`);
  }

  for (const [campo, rotulo] of [
    ['p1', 'P1'],
    ['p2', 'P2'],
    ['pf', 'PF'],
    ['media_ajustada', 'Media ajustada'],
  ]) {
    const erro = validaFaixa(materia[campo], rotulo);
    if (erro) erros.push(erro);
  }

  return { valido: erros.length === 0, erros };
}

// Valida uma lista inteira de uma vez, util antes de mandar tudo pro wasm.
export function validarLista(materias) {
  const problemas = [];

  materias.forEach((m, i) => {
    const { valido, erros } = validarMateria(m);
    if (!valido) problemas.push({ indice: i, nome: m.nome, erros });
  });

  return { valido: problemas.length === 0, problemas };
}
