// Camada que amarra tudo: mantem o estado em memoria, orquestra o calculo no wasm
// e expoe as operacoes que a interface vai consumir.
//
// A ideia central: o Supabase e a fonte da verdade para PERSISTIR, mas o calculo
// roda sempre em cima do array em memoria. Isso deixa a simulacao instantanea,
// sem ida e volta ao banco.

import { chamarCalcularTudo } from './wasm.js';
import { materiasParaString, parseResultado, STATUS } from './formato.js';
import { validarLista } from './validacao.js';
import * as db from './supabase.js';

const estado = {
  materias: [],      // dados crus, espelho do banco
  resultado: null,   // ultimo calculo (materias com media/status + CRs)
  carregando: false,
};

const ouvintes = new Set();

// Inscreve um callback pra ser chamado sempre que o estado mudar.
// Devolve uma funcao pra cancelar a inscricao.
export function inscrever(callback) {
  ouvintes.add(callback);
  return () => ouvintes.delete(callback);
}

function notificar() {
  const snapshot = obterEstado();
  for (const cb of ouvintes) cb(snapshot);
}

export function obterEstado() {
  return {
    materias: estado.materias,
    resultado: estado.resultado,
    carregando: estado.carregando,
  };
}

// ---------------------------------------------------------------
// CALCULO
// ---------------------------------------------------------------

// Roda o calculo no wasm em cima de uma lista qualquer de materias.
// Nao mexe no estado -- e usado tanto pelo fluxo normal quanto pela simulacao.
export async function calcular(materias) {
  const { valido, problemas } = validarLista(materias);
  if (!valido) {
    throw new Error(
      `Dados invalidos:\n${problemas
        .map((p) => `- ${p.nome || `materia #${p.indice}`}: ${p.erros.join(' ')}`)
        .join('\n')}`
    );
  }

  const entrada = materiasParaString(materias);
  const saida = await chamarCalcularTudo(entrada);
  return parseResultado(saida);
}

// Recalcula usando o estado atual e guarda o resultado.
async function recalcular() {
  estado.resultado = await calcular(estado.materias);
  notificar();
}

// ---------------------------------------------------------------
// CICLO DE VIDA / CRUD
// ---------------------------------------------------------------

export async function carregar() {
  estado.carregando = true;
  notificar();

  try {
    estado.materias = await db.listarMaterias();
    await recalcular();
  } finally {
    estado.carregando = false;
    notificar();
  }
}

export async function adicionarMateria(materia) {
  const criada = await db.criarMateria(materia);
  estado.materias = [...estado.materias, criada];
  await recalcular();
  return criada;
}

export async function editarMateria(id, campos) {
  const atualizada = await db.atualizarMateria(id, campos);
  estado.materias = estado.materias.map((m) => (m.id === id ? atualizada : m));
  await recalcular();
  return atualizada;
}

export async function removerMateria(id) {
  await db.deletarMateria(id);
  estado.materias = estado.materias.filter((m) => m.id !== id);
  await recalcular();
}

// ---------------------------------------------------------------
// SIMULACAO
// ---------------------------------------------------------------

// Calcula "e se" sem tocar no banco nem no estado.
// `alteracoes` e um objeto { [idDaMateria]: { p1?, p2?, pf? } }.
//
// Ex: simular({ 12: { pf: 8.5 }, 15: { p2: 6 } })
export async function simular(alteracoes) {
  const materiasSimuladas = estado.materias.map((m) =>
    alteracoes[m.id] ? { ...m, ...alteracoes[m.id] } : m
  );

  return calcular(materiasSimuladas);
}

// Descobre qual nota e necessaria num campo pra atingir um CR alvo.
// Resolve por busca binaria em vez de isolar a equacao: assim continua
// valendo mesmo se a regra de calculo mudar la no C.
//
// Devolve a nota necessaria, ou null se nem 10 for suficiente / se 0 ja bastar.
export async function notaNecessariaPara(idMateria, campo, crAlvo, opcoes = {}) {
  const { precisao = 0.01, escopo = 'geral', periodo = null } = opcoes;

  const lerCr = (resultado) =>
    escopo === 'periodo' ? resultado.crPorPeriodo[periodo] : resultado.crGeral;

  const comNota = async (nota) => {
    const r = await simular({ [idMateria]: { [campo]: nota } });
    return lerCr(r);
  };

  const crComZero = await comNota(0);
  if (crComZero !== null && crComZero >= crAlvo) return 0; // ja da mesmo tirando zero

  const crComDez = await comNota(10);
  if (crComDez === null || crComDez < crAlvo) return null; // impossivel

  let baixo = 0;
  let alto = 10;

  while (alto - baixo > precisao) {
    const meio = (baixo + alto) / 2;
    const cr = await comNota(meio);

    if (cr !== null && cr >= crAlvo) {
      alto = meio;
    } else {
      baixo = meio;
    }
  }

  return Math.ceil(alto * 100) / 100; // arredonda pra cima, pra nao prometer nota insuficiente
}

// ---------------------------------------------------------------
// ORGANIZACAO PRA EXIBICAO
// ---------------------------------------------------------------

// Agrupa o resultado por periodo, em ordem crescente, ja com o CR de cada um.
// Devolve: [{ periodo, materias: [...], cr }]
export function agruparPorPeriodo(resultado) {
  if (!resultado) return [];

  const grupos = new Map();

  for (const m of resultado.materias) {
    if (!grupos.has(m.periodo)) grupos.set(m.periodo, []);
    grupos.get(m.periodo).push(m);
  }

  return [...grupos.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([periodo, materias]) => ({
      periodo,
      materias,
      cr: resultado.crPorPeriodo[periodo] ?? null,
    }));
}

// Materias que ainda dependem de alguma nota -- util pra montar a tela de simulacao.
export function pendentes(resultado) {
  if (!resultado) return [];
  return resultado.materias.filter(
    (m) => m.status === STATUS.PARCIAL || m.status === STATUS.AGUARDANDO_PF
  );
}

// Classificacao de aprovacao/reprovacao. So faz sentido pra materias FINAL --
// PARCIAL/AGUARDANDO_PF ainda nao tem nota fechada pra julgar.
// Decisao de exibicao pura: o C nao sabe (nem precisa saber) o que e "reprovado".
export const NOTA_APROVACAO = 5;

export function situacao(materia) {
  if (materia.status !== STATUS.FINAL) return null;
  return materia.mediafinal < NOTA_APROVACAO ? 'REPROVADO' : 'APROVADO';
}

// Atalho pra pegar so as reprovadas do resultado -- pra você sinalizar na tela
// quais precisam ser recadastradas num periodo seguinte.
export function reprovadas(resultado) {
  if (!resultado) return [];
  return resultado.materias.filter((m) => situacao(m) === 'REPROVADO');
}