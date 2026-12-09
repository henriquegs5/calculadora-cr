// motion/index.js
// Fundacao de movimento: o unico lugar que sabe se o usuario pediu menos
// movimento, se o ponteiro e fino (mouse) e o que ja foi animado.
//
// Regra de re-render (vale pra todo efeito construido em cima daqui):
// o painel de estatisticas e recriado inteiro a cada nota salva. Por isso
// nada de "ja animei" pode morar no DOM -- mora no registro abaixo.
//   - efeito unico (revelar, contar, desenhar): toca UMA vez por sessao;
//   - valor que mudou depois de salvar: interpola do anterior pro novo,
//     nunca recomeca do zero.

// ---------------------------------------------------------------
// PREFERENCIAS DO USUARIO E DO DISPOSITIVO
// ---------------------------------------------------------------

const consultaReduzir = window.matchMedia('(prefers-reduced-motion: reduce)');
const consultaPonteiro = window.matchMedia('(hover: hover) and (pointer: fine)');

const ouvintes = new Set();

function estadoAtual() {
  return {
    reduzirMovimento: consultaReduzir.matches,
    ponteiroFino: consultaPonteiro.matches,
  };
}

// Espelha o estado no <html> pra o CSS poder reagir sem repetir media query
// quando precisar combinar com classes (ex.: [data-ponteiro="fino"] .tile).
function espelharNoDocumento() {
  const { reduzirMovimento, ponteiroFino } = estadoAtual();
  const raiz = document.documentElement;
  raiz.dataset.movimento = reduzirMovimento ? 'reduzido' : 'completo';
  raiz.dataset.ponteiro = ponteiroFino ? 'fino' : 'toque';
}

function aoMudarConsulta() {
  espelharNoDocumento();
  const estado = estadoAtual();
  for (const cb of ouvintes) cb(estado);
}

consultaReduzir.addEventListener('change', aoMudarConsulta);
consultaPonteiro.addEventListener('change', aoMudarConsulta);
espelharNoDocumento();

export const reduzMovimento = () => consultaReduzir.matches;
export const temPonteiroFino = () => consultaPonteiro.matches;

// Efeitos de ponteiro (tilt, magnetico, realce) so existem com mouse e sem
// pedido de movimento reduzido. Um ponto so pra essa decisao.
export const efeitosDePonteiro = () => temPonteiroFino() && !reduzMovimento();

// Inscreve um callback pra quando qualquer preferencia mudar (ex.: o usuario
// liga "reduzir movimento" no sistema com a pagina aberta). Devolve o cancelamento.
export function aoMudarPreferencias(callback) {
  ouvintes.add(callback);
  return () => ouvintes.delete(callback);
}

// ---------------------------------------------------------------
// DURACOES (espelham os tokens de styles.css)
// ---------------------------------------------------------------

export const DURACAO = {
  rapida: 140, // --dur-fast / --dur-micro
  base: 260,   // --dur-base
  lenta: 460,  // --dur-slow / --dur-lento
  desenho: 900, // teto pro desenho do grafico e o preenchimento do anel
};

export const CURVA = {
  saida: 'cubic-bezier(0.16, 1, 0.3, 1)',
  entradaSaida: 'cubic-bezier(0.65, 0, 0.35, 1)',
  toque: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
};

// Com movimento reduzido sobra so o fade curto: nenhuma duracao passa de 150ms.
export const duracao = (ms) => (reduzMovimento() ? Math.min(ms, 150) : ms);

// ---------------------------------------------------------------
// LACO DE QUADROS COMPARTILHADO
// ---------------------------------------------------------------
// Um unico requestAnimationFrame pra todos os efeitos de ponteiro: ele so
// roda enquanto houver alguem inscrito e para sozinho quando todos terminam.

const tarefas = new Set();
let idQuadro = 0;
let ultimoTempo = 0;

function quadro(agora) {
  const dt = ultimoTempo ? Math.min(agora - ultimoTempo, 64) : 16.67;
  ultimoTempo = agora;

  for (const tarefa of [...tarefas]) {
    // a tarefa devolve false quando acabou (ex.: o lerp chegou no alvo)
    if (tarefa(dt, agora) === false) tarefas.delete(tarefa);
  }

  if (tarefas.size > 0) {
    idQuadro = requestAnimationFrame(quadro);
  } else {
    idQuadro = 0;
    ultimoTempo = 0;
  }
}

// Registra `tarefa(dt, agora)` pra rodar a cada quadro. Devolve o cancelamento.
export function aCadaQuadro(tarefa) {
  tarefas.add(tarefa);
  if (!idQuadro) idQuadro = requestAnimationFrame(quadro);
  return () => tarefas.delete(tarefa);
}

export const lerp = (de, para, t) => de + (para - de) * t;

// Lerp independente da taxa de quadros: `fator` e quanto anda num quadro de
// 60fps. Em 120Hz o passo encolhe e o movimento fica igual.
export const lerpSuave = (atual, alvo, fator, dt) =>
  lerp(atual, alvo, 1 - Math.pow(1 - fator, dt / 16.67));

export const limitar = (valor, minimo, maximo) => Math.min(maximo, Math.max(minimo, valor));

// will-change so durante a interacao: deixado ligado, cada cartao vira uma
// camada de GPU permanente e a memoria cresce a toa.
export function ligarWillChange(elemento, propriedades = 'transform') {
  elemento.style.willChange = propriedades;
}
export function desligarWillChange(elemento) {
  elemento.style.willChange = '';
}

// ---------------------------------------------------------------
// REGISTRO DE "JA ANIMADO" E VALORES ANTERIORES
// ---------------------------------------------------------------
// Vive no modulo, fora do DOM, pra sobreviver as reconstrucoes do painel.
// Chaves com prefixo pelo tipo de efeito: 'reveal:kpis', 'count:materias',
// 'draw:chart'.

const animados = new Set();
const anteriores = new Map();

// true so na primeira chamada com a chave; ja deixa marcado.
export function primeiraVez(chave) {
  if (animados.has(chave)) return false;
  animados.add(chave);
  return true;
}

export const jaAnimado = (chave) => animados.has(chave);

// Guarda `novo` e devolve o que estava antes (undefined na primeira vez).
// E a base do "interpola do anterior pro novo" depois de salvar uma nota.
export function trocarValor(chave, novo) {
  const antes = anteriores.get(chave);
  anteriores.set(chave, novo);
  return antes;
}

// Ao deslogar: a proxima sessao (outro usuario, talvez) merece as entradas
// de novo e nao pode interpolar a partir dos numeros de quem saiu.
export function zerarRegistro() {
  animados.clear();
  anteriores.clear();
}
