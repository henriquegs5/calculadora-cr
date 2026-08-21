// store.js
// Camada que amarra tudo: mantem o estado em memoria, orquestra o calculo no wasm
// e expoe as operacoes que a interface vai consumir.
//
// A ideia central: o Supabase e a fonte da verdade para PERSISTIR, mas o calculo
// roda sempre em cima do array em memoria. Isso deixa a simulacao instantanea,
// sem ida e volta ao banco.

import { chamarCalcularTudo } from './wasm.js';
import {
  materiasParaString,
  parseResultado,
  situacao,
  ehEmpate,
  NOTA_APROVACAO,
  STATUS,
} from './formato.js';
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

const rodarWasm = async (materias) =>
  parseResultado(await chamarCalcularTudo(materiasParaString(materias)));

const temEscolha = (m) => m.media_ajustada !== null && m.media_ajustada !== undefined;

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

  const resultado = await rodarWasm(materias);

  // Segunda passada, com media_ajustada zerada: e ela que devolve o valor CHEIO
  // da media (8,85). Sem isso nao ha como saber que houve empate depois que o
  // usuario escolheu 8,8 -- com a escolha aplicada a saida do C nao empata mais
  // e as setas de arredondamento desapareceriam da linha.
  // So roda quando existe alguma escolha salva; sem nenhuma, as duas passadas
  // dariam exatamente o mesmo resultado.
  const cheio = materias.some(temEscolha)
    ? await rodarWasm(materias.map((m) => ({ ...m, media_ajustada: null })))
    : resultado;

  // O C nao conhece ids -- ele so devolve nome/notas/status. Sem reatar o id aqui,
  // a interface nao consegue ligar uma linha calculada de volta ao registro do banco
  // (excluir, editar nota). A chave nome+periodo e segura porque o schema tem
  // unique (user_id, nome, periodo).
  const porChave = new Map(materias.map((m) => [`${m.nome}|${m.periodo}`, m]));

  resultado.materias = resultado.materias.map((m, i) => {
    // a ordem de saida do C espelha a de entrada, entao o indice serve de
    // reserva se a chave nome|periodo nao bater (nao deveria acontecer)
    const origem = porChave.get(`${m.nome}|${m.periodo}`) ?? materias[i] ?? {};

    return {
      ...m,
      id: origem.id ?? null,
      // escolha de arredondamento persistida (null = nenhuma escolha feita)
      mediaAjustada: temEscolha(origem) ? origem.media_ajustada : null,
      // media sem a escolha aplicada: base pra detectar o empate e montar as opcoes
      mediaCheia: cheio.materias[i]?.mediafinal ?? m.mediafinal,
    };
  });

  return resultado;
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
    estado.resultado = await calcular(estado.materias);
  } finally {
    // so desliga o carregando depois do calculo, senao a interface pisca
    // um estado vazio entre "carregou do banco" e "calculou o CR"
    estado.carregando = false;
    notificar();
  }
}

// Descarta o estado ao deslogar, pra sessao seguinte nao comecar vendo
// o boletim de quem saiu.
export function limpar() {
  estado.materias = [];
  estado.resultado = null;
  estado.carregando = false;
}

export async function adicionarMateria(materia) {
  const criada = await db.criarMateria(materia);
  estado.materias = [...estado.materias, criada];
  await recalcular();
  return criada;
}

const CAMPOS_NOTA = ['p1', 'p2', 'pf'];

export async function editarMateria(id, campos) {
  // Mexer em nota invalida a escolha de arredondamento: as opcoes derivam da
  // media calculada, e 8,9 nao e opcao valida pra uma media que virou 7,2.
  // A regra fica aqui, e nao em quem chama, pra nao dar pra esquecer dela.
  const mexeuEmNota = CAMPOS_NOTA.some((campo) => campo in campos);
  const alvo =
    mexeuEmNota && !('media_ajustada' in campos)
      ? { ...campos, media_ajustada: null }
      : campos;

  const atualizada = await db.atualizarMateria(id, alvo);
  estado.materias = estado.materias.map((m) => (m.id === id ? atualizada : m));
  await recalcular();
  return atualizada;
}

// Grava a escolha do usuario num empate de arredondamento.
// `valor` null significa "sem escolha": volta a valer a media cheia do C.
export function definirMediaAjustada(id, valor) {
  return editarMateria(id, { media_ajustada: valor });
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
// Ex: simular({ 12: { pf: 8.5 } })
export async function simular(alteracoes) {
  const materiasSimuladas = estado.materias.map((m) => {
    const mudanca = alteracoes[m.id];
    if (!mudanca) return m;

    // mesma regra do editarMateria: nota nova descarta o arredondamento antigo
    const mexeuEmNota = CAMPOS_NOTA.some((campo) => campo in mudanca);
    return { ...m, ...mudanca, media_ajustada: mexeuEmNota ? null : m.media_ajustada };
  });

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
// ORDENACAO
// ---------------------------------------------------------------

export const COLUNAS_ORDENAVEIS = ['p1', 'p2', 'pf', 'media'];

const porNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');

// Ciclo de um clique no cabecalho de coluna:
//   1o clique -> decrescente
//   2o clique -> crescente
//   3o clique -> null, que e a ordem alfabetica padrao
export function proximaOrdem(ordem, coluna) {
  if (!ordem || ordem.coluna !== coluna) return { coluna, direcao: 'desc' };
  if (ordem.direcao === 'desc') return { coluna, direcao: 'asc' };
  return null;
}

// `ordem` null (ou sem coluna) devolve a ordem alfabetica.
export function ordenarMaterias(materias, ordem) {
  const lista = [...materias];

  if (!ordem || !ordem.coluna) return lista.sort(porNome);

  const ler = (m) => (ordem.coluna === 'media' ? m.mediafinal : m[ordem.coluna]);

  return lista.sort((a, b) => {
    const va = ler(a);
    const vb = ler(b);

    // Nulo vai pro fim nas DUAS direcoes: quem nao tem nota nessa coluna nao
    // deve liderar o crescente so por falta de valor. Nao vale na alfabetica.
    if (va === null && vb === null) return porNome(a, b);
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va === vb) return porNome(a, b);

    return ordem.direcao === 'desc' ? vb - va : va - vb;
  });
}

// ---------------------------------------------------------------
// ORGANIZACAO PRA EXIBICAO
// ---------------------------------------------------------------

// Agrupa o resultado por periodo, em ordem crescente, ja com o CR de cada um.
// `ordens` e opcional: um Map periodo -> { coluna, direcao }, porque a ordenacao
// e por periodo e nao global (clicar no periodo 2 nao afeta os outros).
// Devolve: [{ periodo, materias, cr, crAcumulado }]
export function agruparPorPeriodo(resultado, ordens = null) {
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
      materias: ordenarMaterias(materias, ordens?.get(periodo) ?? null),
      cr: resultado.crPorPeriodo[periodo] ?? null,
      crAcumulado: resultado.crAcumuladoPorPeriodo[periodo] ?? null,
    }));
}

// Materias que ainda dependem de alguma nota -- util pra montar a tela de simulacao.
export function pendentes(resultado) {
  if (!resultado) return [];
  return resultado.materias.filter(
    (m) => m.status === STATUS.PARCIAL || m.status === STATUS.AGUARDANDO_PF
  );
}

// A regra de aprovacao mora em formato.js (modulo puro, sem dependencia de rede).
// Reexportada aqui por conveniencia de quem ja consome o store.
export { situacao, NOTA_APROVACAO };

// Atalho pra pegar so as reprovadas do resultado -- pra sinalizar na tela
// quais precisam ser recadastradas num periodo seguinte.
export function reprovadas(resultado) {
  if (!resultado) return [];
  return resultado.materias.filter((m) => situacao(m) === 'REPROVADO');
}

// Materias com empate de arredondamento em aberto: a media caiu em x,x5 e o
// usuario ainda nao decidiu se sobe ou desce.
export function empatesEmAberto(resultado) {
  if (!resultado) return [];
  return resultado.materias.filter((m) => ehEmpate(m.mediaCheia) && m.mediaAjustada === null);
}

// ---------------------------------------------------------------
// ESTATISTICAS
// ---------------------------------------------------------------

const RANKING_MAX = 5;

// Tudo aqui e derivado do que o C ja devolveu: ordenacao, contagem e diferenca.
// Nenhuma media e nenhum CR e recalculado em JS.
export function estatisticas(resultado) {
  if (!resultado || resultado.materias.length === 0) return null;

  const materias = resultado.materias;

  const serie = Object.keys(resultado.crPorPeriodo)
    .map(Number)
    .sort((a, b) => a - b)
    .map((periodo) => ({
      periodo,
      cr: resultado.crPorPeriodo[periodo] ?? null,
      acumulado: resultado.crAcumuladoPorPeriodo[periodo] ?? null,
    }));

  // Ranking de materias: PARCIAL e AGUARDANDO_PF ENTRAM, pra dar pra simular
  // com nota em andamento. So SEM_NOTAS sai, porque nao tem valor nenhum.
  // A marca `provisoria` existe pra interface poder distinguir: uma materia com
  // so a P1 = 10 lidera o ranking sem ter terminado.
  const melhoresMedias = materias
    .filter((m) => m.status !== STATUS.SEM_NOTAS && m.mediafinal !== null)
    .sort((a, b) => b.mediafinal - a.mediafinal || porNome(a, b))
    .slice(0, RANKING_MAX)
    .map((m) => ({ ...m, provisoria: m.status !== STATUS.FINAL }));

  const melhoresPeriodos = serie
    .filter((p) => p.cr !== null)
    .sort((a, b) => b.cr - a.cr || a.periodo - b.periodo)
    .slice(0, RANKING_MAX);

  const concluidas = materias.filter((m) => m.status === STATUS.FINAL).length;

  // "aprovadas sem PF": fechou no >= 7 da parcial, sem precisar de prova final
  const aprovadasSemPf = materias.filter(
    (m) => m.status === STATUS.FINAL && m.pf === null && situacao(m) === 'APROVADO'
  ).length;

  // Variacao do CR acumulado do ultimo periodo frente ao anterior: e o numero
  // que responde "estou subindo ou descendo?". Usa o acumulado, e nao o CR do
  // periodo, porque e o acumulado que representa o CR do curso.
  const comAcumulado = serie.filter((p) => p.acumulado !== null);
  const ultimo = comAcumulado.at(-1) ?? null;
  const anterior = comAcumulado.at(-2) ?? null;

  return {
    serie,
    melhoresMedias,
    melhoresPeriodos,
    totalMaterias: materias.length,
    concluidas,
    aprovadasSemPf,
    pendentes: materias.length - concluidas,
    variacaoCr: ultimo && anterior ? ultimo.acumulado - anterior.acumulado : null,
    periodoAtual: ultimo?.periodo ?? null,
    periodoAnterior: anterior?.periodo ?? null,
  };
}
