// motion/fixo.js
// Cabecalho de periodo fixo: o `position: sticky` e do CSS; aqui so se decide
// QUANDO ele esta preso, pra a sombra/desfoque aparecer so nesse momento.
//
// Um sentinela de 1px fica logo acima do cabecalho. Saiu pelo topo da tela =
// o cabecalho esta grudado. Nada de listener de scroll lendo layout.

let observador = null;

function aoCruzar(entradas) {
  for (const entrada of entradas) {
    const cabecalho = entrada.target.nextElementSibling;
    if (!cabecalho) continue;
    const preso = !entrada.isIntersecting && entrada.boundingClientRect.top < 0;
    cabecalho.classList.toggle('fixado', preso);
  }
}

// Chamado a cada render: as secoes sao recriadas, entao a observacao antiga
// e descartada inteira (sem vazar nos nos que sairam do DOM).
export function observarCabecalhosFixos(raiz) {
  if (typeof IntersectionObserver === 'undefined') return;
  observador ??= new IntersectionObserver(aoCruzar, { threshold: 0 });
  observador.disconnect();
  for (const sentinela of raiz.querySelectorAll('.sentinela-fixo')) observador.observe(sentinela);
}
