// Traducao entre o mundo JS (objetos) e o formato de string que o C entende.
// O C nunca ve JSON -- ele so recebe e devolve linhas separadas por virgula.

export const STATUS = {
  SEM_NOTAS: 'SEM_NOTAS',
  PARCIAL: 'PARCIAL',
  AGUARDANDO_PF: 'AGUARDANDO_PF',
  FINAL: 'FINAL',
};

// O C espera o texto "nan" quando a nota ainda nao foi digitada.
// null, undefined e string vazia viram "nan"; qualquer outra coisa vira numero.
function nota(valor) {
  if (valor === null || valor === undefined || valor === '') return 'nan';
  const n = Number(valor);
  return Number.isNaN(n) ? 'nan' : String(n);
}

// Converte um array de materias em uma string no formato de entrada do C:
//   nome,peso,p1,p2,pf,periodo  (uma linha por materia)
export function materiasParaString(materias) {
  return materias
    .map((m) =>
      [
        m.nome,
        m.peso,
        nota(m.p1),
        nota(m.p2),
        nota(m.pf),
        m.periodo,
      ].join(',')
    )
    .join('\n');
}

// Converte texto vindo do C em numero, tratando "nan" como null.
// Usar null (em vez de NaN do JS) deixa mais explicito na hora de renderizar.
function numeroOuNull(texto) {
  if (texto === undefined || texto.trim().toLowerCase() === 'nan') return null;
  const n = parseFloat(texto);
  return Number.isNaN(n) ? null : n;
}

// Parseia a saida do C. Formato de cada linha:
//   materia:   nome,peso,p1,p2,pf,periodo,mediafinal,status
//   CR geral:  CR_GERAL,<valor>
//   CR periodo: CR_PERIODO,<periodo>,<valor>
export function parseResultado(saida) {
  const resultado = {
    materias: [],
    crGeral: null,
    crPorPeriodo: {},
  };

  if (!saida || !saida.trim()) return resultado;

  for (const linha of saida.trim().split('\n')) {
    const campos = linha.split(',');

    if (campos[0] === 'CR_GERAL') {
      resultado.crGeral = numeroOuNull(campos[1]);
      continue;
    }

    if (campos[0] === 'CR_PERIODO') {
      const periodo = parseInt(campos[1], 10);
      resultado.crPorPeriodo[periodo] = numeroOuNull(campos[2]);
      continue;
    }

    if (campos.length < 8) continue; // linha inesperada, ignora

    resultado.materias.push({
      nome: campos[0],
      peso: parseInt(campos[1], 10),
      p1: numeroOuNull(campos[2]),
      p2: numeroOuNull(campos[3]),
      pf: numeroOuNull(campos[4]),
      periodo: parseInt(campos[5], 10),
      mediafinal: numeroOuNull(campos[6]),
      status: campos[7],
    });
  }

  return resultado;
}