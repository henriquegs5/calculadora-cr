// formato.js
// Traducao entre o mundo JS (objetos) e o formato de string que o C entende,
// mais a formatacao numerica que a interface usa.
// O C nunca ve JSON -- ele so recebe e devolve linhas separadas por virgula.

export const STATUS = {
  SEM_NOTAS: 'SEM_NOTAS',
  PARCIAL: 'PARCIAL',
  AGUARDANDO_PF: 'AGUARDANDO_PF',
  FINAL: 'FINAL',
};

// Nota de corte para aprovacao. O C nao sabe o que e "reprovado" -- ele so
// informa se a nota esta fechada (FINAL). Interpretar isso e decisao daqui,
// entao trocar a regra da instituicao e mudar esta constante.
export const NOTA_APROVACAO = 5;

// Espelha o limiar que o C usa pra decidir se a PF entra na conta.
// Aqui ele serve pra UMA coisa so: saber se o campo de PF deve ficar
// habilitado na interface. O calculo continua morando inteiro no C.
export const PARCIAL_DISPENSA_PF = 7;

// Peso assumido quando o campo fica vazio no cadastro: so nome e periodo sao
// obrigatorios, mas o C precisa de um inteiro pra ponderar o CR.
export const PESO_PADRAO = 1;

// Devolve 'APROVADO' | 'REPROVADO' | null.
// null significa que ainda nao da pra julgar: a nota nao fechou.
export function situacao(materia) {
  if (materia.status !== STATUS.FINAL) return null;
  return materia.mediafinal < NOTA_APROVACAO ? 'REPROVADO' : 'APROVADO';
}

// A PF so faz sentido quando P1 e P2 estao preenchidas e a parcial ficou
// abaixo do limiar -- fora disso ela nem entra no calculo do C.
export function pfHabilitada(p1, p2) {
  if (p1 === null || p2 === null || Number.isNaN(p1) || Number.isNaN(p2)) return false;
  return (p1 + p2) / 2 < PARCIAL_DISPENSA_PF;
}

// ---------------------------------------------------------------
// NUMERO <-> TEXTO
// ---------------------------------------------------------------
// A interface exibe numero com virgula e aceita virgula ou ponto na digitacao.
// Toda conversao passa por aqui pra nao espalhar troca de separador pelo codigo.

// Devolve:
//   null -> campo ausente (vazio)
//   NaN  -> tem conteudo, mas nao e numero
// Separar os dois casos importa: a validacao precisa aceitar o vazio e
// recusar o invalido, e ambos viram "nan" na hora de falar com o C.
export function paraNumero(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number') return Number.isNaN(valor) ? NaN : valor;

  const limpo = String(valor).trim().replace(',', '.');
  if (limpo === '') return null;

  const n = Number(limpo);
  return Number.isNaN(n) ? NaN : n;
}

const ausente = (n) => n === null || Number.isNaN(n);

// Numero com casas fixas, virgula como separador. Pra colunas alinhadas.
export function paraTexto(valor, casas) {
  const n = paraNumero(valor);
  if (ausente(n)) return '';
  return n.toFixed(casas).replace('.', ',');
}

// Numero como o usuario digitaria: sem casas penduradas (8 vira "8", nao "8,0").
// Usado dentro de campos editaveis, onde "8,00" seria ruido.
export function paraTextoEnxuto(valor) {
  const n = paraNumero(valor);
  if (ausente(n)) return '';
  return String(Number(n.toFixed(2))).replace('.', ',');
}

// Media e nota tem precisao variavel: a media oficial tem 1 casa, mas num
// empate sem escolha ela sai com 2 (8,85). Exibir sempre 2 casas mostraria
// "6,40" pra uma media que e 6,4.
export function textoDecimal(valor) {
  const n = paraNumero(valor);
  if (ausente(n)) return '—';
  return paraTexto(n, Math.round(n * 100) % 10 === 0 ? 1 : 2);
}

// ---------------------------------------------------------------
// ARREDONDAMENTO DA MEDIA
// ---------------------------------------------------------------

// Empate: a segunda decimal e exatamente 5, entao arredondar pra 1 casa nao
// tem resposta unica e quem decide e o usuario.
// Comparado em centavos inteiros -- testar o float direto erraria por
// representacao binaria (8.85 vezes 100 nao da exatamente 885).
export function ehEmpate(media) {
  const n = paraNumero(media);
  if (ausente(n)) return false;
  return Math.round(n * 100) % 10 === 5;
}

// As tres opcoes de um empate, a partir do valor cheio devolvido pelo C:
//   8,85 -> { piso: 8.8, cheio: 8.85, teto: 8.9 }
export function opcoesArredondamento(mediaCheia) {
  const centavos = Math.round(paraNumero(mediaCheia) * 100);
  return {
    piso: (centavos - 5) / 100,
    cheio: centavos / 100,
    teto: (centavos + 5) / 100,
  };
}

// ---------------------------------------------------------------
// SERIALIZACAO PRO C
// ---------------------------------------------------------------

// O C espera o texto "nan" quando o valor ainda nao existe.
function campoOpcional(valor) {
  const n = paraNumero(valor);
  return ausente(n) ? 'nan' : String(n);
}

// Peso nunca pode sair como "nan": o sscanf do C exige os 7 campos e
// descartaria a linha inteira.
function campoPeso(valor) {
  const n = paraNumero(valor);
  return ausente(n) ? PESO_PADRAO : Math.trunc(n);
}

// Converte um array de materias na string de entrada do C:
//   nome,peso,p1,p2,pf,periodo,media_ajustada  (uma linha por materia)
export function materiasParaString(materias) {
  return materias
    .map((m) =>
      [
        m.nome,
        campoPeso(m.peso),
        campoOpcional(m.p1),
        campoOpcional(m.p2),
        campoOpcional(m.pf),
        m.periodo,
        campoOpcional(m.media_ajustada),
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
//   materia:      nome,peso,p1,p2,pf,periodo,mediafinal,status
//   CR geral:     CR_GERAL,<valor>
//   CR periodo:   CR_PERIODO,<periodo>,<valor>
//   CR acumulado: CR_ACUMULADO,<periodo>,<valor>
export function parseResultado(saida) {
  const resultado = {
    materias: [],
    crGeral: null,
    crPorPeriodo: {},
    crAcumuladoPorPeriodo: {},
  };

  if (!saida || !saida.trim()) return resultado;

  for (const linha of saida.trim().split('\n')) {
    const campos = linha.split(',');

    if (campos[0] === 'CR_GERAL') {
      resultado.crGeral = numeroOuNull(campos[1]);
      continue;
    }

    if (campos[0] === 'CR_PERIODO') {
      resultado.crPorPeriodo[parseInt(campos[1], 10)] = numeroOuNull(campos[2]);
      continue;
    }

    if (campos[0] === 'CR_ACUMULADO') {
      resultado.crAcumuladoPorPeriodo[parseInt(campos[1], 10)] = numeroOuNull(campos[2]);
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
