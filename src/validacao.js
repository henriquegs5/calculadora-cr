// Primeira linha de defesa. O C confia no que recebe: ele valida formato de string,
// mas nao valida se uma nota faz sentido (ex: nota 50 passaria batido).

export const NOTA_MIN = 0;
export const NOTA_MAX = 10;
export const PERIODO_MAX = 19; // o C usa MAX_PERIODOS 20, entao o indice valido vai ate 19

// Valida uma nota opcional (p1, p2, pf podem estar vazias).
// Devolve mensagem de erro ou null se estiver tudo certo.
function validaNota(valor, rotulo) {
  if (valor === null || valor === undefined || valor === '') return null; // vazio e permitido

  const n = Number(valor);
  if (Number.isNaN(n)) return `${rotulo} precisa ser um numero.`;
  if (n < NOTA_MIN || n > NOTA_MAX) return `${rotulo} precisa estar entre ${NOTA_MIN} e ${NOTA_MAX}.`;
  return null;
}

// Valida uma materia inteira. Devolve { valido, erros: [...] }.
export function validarMateria(materia) {
  const erros = [];

  if (!materia.nome || !materia.nome.trim()) {
    erros.push('Nome da materia e obrigatorio.');
  }

  // o formato de string usa virgula como separador, entao nome com virgula quebraria o parsing
  if (materia.nome && materia.nome.includes(',')) {
    erros.push('Nome da materia nao pode conter virgula.');
  }

  const peso = Number(materia.peso);
  if (!Number.isInteger(peso) || peso <= 0) {
    erros.push('Peso precisa ser um numero inteiro maior que zero.');
  }

  const periodo = Number(materia.periodo);
  if (!Number.isInteger(periodo) || periodo < 0 || periodo > PERIODO_MAX) {
    erros.push(`Periodo precisa ser um inteiro entre 0 e ${PERIODO_MAX}.`);
  }

  for (const [campo, rotulo] of [['p1', 'P1'], ['p2', 'P2'], ['pf', 'PF']]) {
    const erro = validaNota(materia[campo], rotulo);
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