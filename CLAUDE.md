# CLAUDE.md

## Regra principal: README sempre atualizado

Toda mudança no código exige atualizar o [README.md](README.md) **na mesma tarefa**. Vale para nova funcionalidade, correção que mude comportamento, alteração de fórmula ou arredondamento, dependência nova ou removida, mudança de comando e mudança na estrutura de pastas.

Antes de dar qualquer alteração por concluída, confira se o README ainda reflete:

- **Funcionalidades**: a lista bate com o que a interface realmente faz.
- **Fórmula do CR**: a seção "O que é o CR" bate com [calculacr.c](calculacr.c) (médias, regra da PF, arredondamento, pesos, aprovação).
- **Pré-requisitos**: versões de Node e demais ferramentas.
- **Instalação e execução**: comandos, variáveis do `.env`, porta.
- **Estrutura de pastas**: cada arquivo ou pasta listado existe, e arquivos novos estão listados.

Se algo no README não puder ser confirmado no código, escreva isso no próprio texto em vez de inventar.

## Resumo do projeto

Calculadora de CR (Coeficiente de Rendimento) multiusuário. O cálculo mora em C compilado para WebAssembly. A interface é JavaScript puro com Vite, e o Supabase cuida do login e do banco (Postgres com RLS).

Fluxo: `render.js` (DOM) ← `main.js` (eventos) ← `store.js` (estado) → `wasm.js` → `calculadora_cr.wasm`; `store.js` → `supabase.js` (persistência).

## Comandos

```bash
npm install        # instalar dependências
npm run dev        # servidor de desenvolvimento em http://localhost:5173
npm run build      # build de produção em dist/
npm run preview    # serve o build localmente

gcc calculacr.c -o teste -lm && ./teste   # teste nativo da lógica em C (teste.exe no Windows)
```

Não há suite de testes automatizados em JS nem script `npm test`. A verificação é o teste nativo do C e o uso no navegador.

Recompilar o wasm (só ao alterar o C, exige Emscripten):

```bash
emcc calculacr.c -o calculadora_cr.js -s EXPORTED_RUNTIME_METHODS='["ccall","allocateUTF8"]' -s EXPORTED_FUNCTIONS='["_calcularTudo","_liberarMemoria","_free"]' -O2
```

O `.env` precisa de `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (modelo em `env.example`). Nunca commitar o `.env`.

## Convenções de código

- **Idioma**: nomes de variáveis, funções e comentários em português (`criarLinha`, `calcularTudo`, `mediafinal`). Comentários explicam o *porquê*, não o *o quê*, e costumam ser escritos sem acentos.
- **O cálculo de notas fica no C.** O JS não reimplementa média, regra da PF, arredondamento nem CR. Ele serializa, chama o wasm e interpreta. Se uma regra de cálculo mudar, mude em `calculacr.c`, recompile e atualize o README. (Os rótulos do gráfico, como média dos períodos, são médias simples sobre números que o C já devolveu.)
- **Contrato JS ↔ C** é texto CSV: `nome,peso,p1,p2,pf,periodo,media_ajustada` na entrada, com `nan` para ausente. Mudar o formato exige alterar `calculacr.c`, `formato.js` e o README juntos.
- **ES modules** (`"type": "module"`), sem framework e sem bibliotecas de gráfico.
- **DOM**: sempre `createElement`/`textContent` pelo helper `el()` de `render.js`. Nunca `innerHTML` com dado do usuário. SVG via helper `svg()` (createElementNS).
- **Camadas**: `render.js` não conhece Supabase nem wasm e não guarda estado de negócio. `supabase.js` só faz CRUD. `store.js` orquestra. `formato.js` e `validacao.js` são puros.
- **Validação** em `validacao.js` antes de chamar o wasm ou o banco: nota de 0 a 10, período de 0 a 19, nome sem vírgula nem quebra de linha e com até 99 caracteres, peso inteiro positivo.
- **Estado de tela** (ordenação, itens fixados no gráfico, linha em edição) não vai para o banco e não sobrevive ao recarregamento.
- **Listas reconciliadas por id** em `main.js` (cache de linhas), para não reanimar a tela inteira a cada nota lançada.
- **Acessibilidade**: manter `aria-*`, foco visível e `prefers-reduced-motion`.
- **Movimento**: preferências e estado de animação vêm de `src/motion/index.js` (`reduzMovimento`, `efeitosDePonteiro`, `primeiraVez`, `trocarValor`). Efeito único toca uma vez por sessão, e valor que muda interpola do anterior, sem recomeçar do zero, porque o painel é recriado a cada render. Anime só `transform` e `opacity` (mais `stroke-dashoffset` no gráfico). Nada acima de 500ms, exceto o desenho do gráfico e o anel (até 900ms), a contagem inicial dos KPIs (700ms), a mola do aperto do anel (até 700ms) e a fumaça do gráfico (1,2–1,6s, desenhada em canvas, fora da regra de transform/opacity).
  - `render.js` só declara o que pode animar, com atributos (`data-tilt`, `data-realce`, `data-contar`) e o sentinela `.sentinela-fixo`. Quem decide e executa é `src/motion/`, chamado por `main.js` depois de inserir os nós.
  - Listeners de ponteiro só em elementos estáveis: delegação no `#app`, ou elementos fixos do `index.html`. Nunca em nós que o `render.js` ou o `grafico.js` recriam.
  - O gráfico (`src/grafico.js`) guarda o estado de interação (período fixado, séries desligadas) no módulo, e o DOM é só reflexo dele (`pintar`). Ao recriar o cartão, o estado é reaplicado e nada é animado de novo.
  - Tilt e ímã nunca no mesmo elemento. Tabelas, linhas, gráfico e rankings não recebem nenhum dos dois.
  - Estado visual que precisa sobreviver ao re-render e não é DOM (a fumaça em canvas, `src/motion/fumaca.js`) vive num único nó do módulo, que é **movido** para o cartão novo, nunca recriado.
- **CSS** em um único `styles.css`.
- **Temas (tokens)**: toda cor vem de custom properties. Os valores claros ficam em `:root` e os escuros em `:root[data-tema="escuro"]`. Regras:
  - Nunca escreva hex/rgb num componente. Se precisar de uma cor nova, crie o token **nos dois blocos** (claro e escuro) e use `var(--token)`. Sombras usam `rgb(var(--sombra) / alfa)`.
  - Token usado como texto tem que dar ≥ 4,5:1 contra os fundos onde aparece (`--bg`, `--bg-subtle`, `--bg-elevated`, e o `-wash` correspondente), nos dois temas. `--accent` é decorativo (linhas, preenchimentos); texto em teal usa `--accent-deep`.
  - Cores lidas pelo JS (fumaça: `--fumaca`, `--fumaca-2`; barra do navegador: `--cor-navegador`) são lidas na hora do uso, para a troca de tema valer sem recarregar.
  - O tema inicial é aplicado pelo script inline do `<head>` do `index.html` (antes do CSS pintar). `src/tema.js` cuida do botão, da troca animada e do `localStorage` (sempre com try/catch).
