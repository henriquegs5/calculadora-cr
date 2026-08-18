// Ponte entre o JS e o módulo C compilado pra WebAssembly.
// Responsável por: carregar o módulo, alocar/liberar memória e chamar calcularTudo.

let modulePromise = null;

// Carrega o módulo wasm uma única vez e reaproveita nas chamadas seguintes.
// O emcc gera um global `Module` que só fica utilizável depois do runtime inicializar.
export function carregarWasm() {
  if (modulePromise) return modulePromise;

  modulePromise = new Promise((resolve, reject) => {
    if (typeof Module === 'undefined') {
      reject(new Error('Module nao encontrado. Inclua calculadora_cr.js antes deste script.'));
      return;
    }

    // se o runtime ja estiver pronto, resolve na hora
    if (Module.calledRun) {
      resolve(Module);
      return;
    }

    Module.onRuntimeInitialized = () => resolve(Module);
    Module.onAbort = (motivo) => reject(new Error(`wasm abortou: ${motivo}`));
  });

  return modulePromise;
}

// Chama calcularTudo passando a string de entrada e devolve a string de saida.
// Cuida da alocacao e da liberacao dos dois ponteiros envolvidos:
//   - ptrEntrada: alocado aqui no JS, precisa de _free
//   - ptrSaida:   alocado no C dentro de calcularTudo, precisa de liberarMemoria
export async function chamarCalcularTudo(stringEntrada) {
  const mod = await carregarWasm();

  let ptrEntrada = 0;
  let ptrSaida = 0;

  try {
    ptrEntrada = mod.allocateUTF8(stringEntrada);
    ptrSaida = mod.ccall('calcularTudo', 'number', ['number'], [ptrEntrada]);

    if (!ptrSaida) {
      throw new Error('calcularTudo devolveu ponteiro nulo');
    }

    return mod.UTF8ToString(ptrSaida);
  } finally {
    // roda mesmo se der erro no meio, pra nao vazar memoria dentro do heap do wasm
    if (ptrEntrada) mod._free(ptrEntrada);
    if (ptrSaida) mod.ccall('liberarMemoria', null, ['number'], [ptrSaida]);
  }
}