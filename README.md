# calculadora-cr

Calculadora de **Coeficiente de Rendimento (CR)** acadêmico. Você cadastra as matérias de cada período, lança as notas conforme elas saem e acompanha o CR geral, por período e acumulado, com gráfico e rankings. Cada pessoa entra com email e senha e só enxerga as próprias matérias.

Toda a conta (médias, regra da PF, arredondamento e CRs) é feita por um módulo em **C compilado para WebAssembly**. O JavaScript só monta a entrada, chama o módulo e mostra o resultado.

## O que é o CR e qual fórmula esta calculadora usa

O CR resume o desempenho do aluno em um único número: a média das notas finais das matérias, ponderada pelo peso de cada uma. As regras abaixo foram conferidas em [calculacr.c](calculacr.c) e [src/formato.js](src/formato.js). Instituições diferentes usam regras diferentes, então estas são as **desta** calculadora.

**1. Média parcial da matéria**

| Notas lançadas | Média parcial |
| --- | --- |
| nenhuma | não existe (status `SEM_NOTAS`) |
| só P1 ou só P2 | a própria nota (status `PARCIAL`) |
| P1 e P2 | `(P1 + P2) / 2` |

**2. Média final da matéria** (com P1 e P2 lançadas)

- Parcial `>= 7`: a média final é a própria parcial. A PF não entra na conta. Status `FINAL`.
- Parcial `< 7` sem PF: status `AGUARDANDO_PF`, e a média exibida é a parcial.
- Parcial `< 7` com PF: média final `(parcial + PF) / 2`. Status `FINAL`.

**3. Arredondamento para 1 casa decimal**

Primeiro o valor é arredondado para 2 casas. Depois, olhando a segunda casa:

- menor que 5: desce (6,43 vira 6,4);
- maior que 5: sobe (4,96 vira 5,0);
- exatamente 5 (ex.: 8,85): é um **empate**. A calculadora não decide, quem escolhe é o usuário (8,8 ou 8,9). Sem escolha, vale o valor com 2 casas (8,85).

**4. CR**

```
CR = soma(média_final × peso) / soma(pesos)
```

- Usa a média final **já arredondada** de cada matéria.
- Matérias `SEM_NOTAS` ficam de fora. Matérias `PARCIAL` e `AGUARDANDO_PF` entram com a média que já existe, para refletir o efeito de uma nota em tempo real.
- Peso vazio no cadastro vale 1.
- **CR geral**: todas as matérias.
- **CR do período N**: só as matérias do período N.
- **CR acumulado no período N**: todas as matérias com período menor ou igual a N.

**5. Situação**

Matéria com status `FINAL` e média `>= 5` é **aprovada**, abaixo disso **reprovada** (constante `NOTA_APROVACAO` em [src/formato.js](src/formato.js)). Matéria que ainda espera nota não é julgada.

## Funcionalidades

**Cálculos automáticos** (recalculados a cada alteração)
- Média parcial, final e status de cada matéria.
- CR geral (mostrado no anel do topo), CR de cada período e CR acumulado.
- Arredondamento com tratamento de empate, como descrito acima.

**Cadastro e edição**
- Cadastro por nome, período, peso e notas P1, P2 e PF. Só nome e período são obrigatórios.
- A PF só habilita quando a parcial (P1+P2)/2 fica abaixo de 7. Se a parcial sobe para 7 ou mais, a PF é esvaziada e desabilitada (o valor digitado fica guardado na tela e volta se a parcial cair de novo).
- Edição direto na linha (notas e peso). Enter salva e Escape cancela. Nome e período não mudam depois de criados.
- Exclusão de matéria.
- Mexer em qualquer nota descarta a escolha de arredondamento daquela matéria.
- Quando há empate, aparecem setas para escolher entre piso, valor cheio e teto.

**Validações**
- Nome obrigatório, até 99 caracteres, sem vírgula nem quebra de linha.
- Período obrigatório, inteiro de 0 a 19.
- Peso inteiro maior que zero (vazio vira 1).
- Notas entre 0 e 10. Os campos só aceitam dígitos, com até 2 casas decimais, e aceitam vírgula ou ponto.

**Visões**
- **Por período** (`#/periodos`): matérias agrupadas por período, com o CR do período e o acumulado. Mostra também o painel de estatísticas.
- **Consolidado** (`#/consolidado`): todas as matérias em uma lista só, com coluna de período.
- Ordenação por P1, P2, PF ou média (1º clique decrescente, 2º crescente, 3º volta à ordem alfabética). No modo por período, cada período tem a sua ordenação.

**Painel de estatísticas** (visão por período)
- **Gráfico de evolução do CR** ([src/grafico.js](src/grafico.js), SVG feito à mão, sem biblioteca).
  - **Séries:** *Notas por período* (tracejada) e *CR acumulado* (sólida) aparecem ligadas. A legenda no canto superior direito liga e desliga cada uma.
  - **Leitura:** uma linha fixa sob o título mostra os valores. Parada, ela diz "Passe o mouse ou toque no gráfico". Ativa, mostra por exemplo "Período 3 · CR acumulado 8,16 · Notas do período 8,18". A linha tem altura reservada, então o cartão não muda de tamanho.
  - **Mouse:** passar o mouse em qualquer ponto do gráfico seleciona o período mais próximo na horizontal. Aparecem uma linha vertical fina, os pontos ampliados e o valor ao lado de cada ponto. A série mais próxima do cursor fica em destaque e a outra esmaece. Apontar uma série na legenda tem o mesmo efeito.
  - **Fixar:** clicar fixa o período, e a leitura mostra a marca "fixado". Clicar de novo no mesmo período, clicar fora do gráfico ou apertar Esc solta. O período fixado continua fixado depois de salvar uma nota.
  - **Eixo Y ajustado aos dados:** vai do menor ao maior valor das séries ligadas e das referências, com folga de 0,25, arredondado para meio ponto, com altura mínima de 1,0 e sempre entre 0 e 10. Ligar ou desligar uma série pode reajustar o eixo.
  - **Tela estreita** (abaixo de 600px): o gráfico fica mais alto, em proporção 4:3, e os números dos eixos mantêm pelo menos 11px.
  - **Referências no eixo Y:** *Média dos períodos* (média simples dos CRs de cada período), *Média dos CRs* (média simples dos CRs acumulados) e *CR atual* (último CR acumulado) viram pílulas coloridas com o valor.
    - Valores iguais (com 2 casas) se juntam numa pílula só, com ponto de várias cores.
    - Valores próximos são afastados, e uma marca curta no eixo indica a altura exata.
    - Apontar uma pílula, ou focá-la pelo teclado, desenha uma guia tracejada na altura do valor e mostra o significado na leitura.
    - Clicar ou tocar uma pílula a **seleciona**: a guia e o significado ficam visíveis. Clicar de novo na mesma pílula desmarca, clicar em outra troca, e Esc, clicar num período ou clicar fora do cartão também desmarcam. O estado sai em `aria-pressed`.
  - **Teclado:** o gráfico recebe foco com Tab. ←/→ trocam de período, Enter fixa e Esc solta. A leitura é anunciada por leitores de tela (`aria-live`).
  - **Toque:** tocar seleciona e fixa o período mais próximo. Tocar uma pílula mostra o significado. Nenhuma informação depende só de hover.
  - **Tabela:** "Ver como tabela" mostra os mesmos números em formato de tabela.
  - **Persistência:** séries desligadas, período fixado e pílula selecionada permanecem ao lançar notas, e voltam ao padrão ao recarregar ou sair da conta.
  - **Fumaça:** clicar ou tocar no fundo do cartão (cabeçalho, plano ou margem) solta um sopro de fumaça macio que se espalha, sobe e some. Clicar num período também o fixa. Botões, pílulas e a tabela não soltam fumaça.
- Resumo: matérias, concluídas, aprovadas sem PF, pendentes e variação do CR acumulado entre os dois últimos períodos.
- Rankings: 5 melhores médias de matérias e 5 melhores períodos.

**Tema claro e escuro**
- Segue o tema do sistema (`prefers-color-scheme`) até o usuário escolher.
- O botão com sol/lua ao lado de "sair" alterna o tema. A escolha fica salva no navegador (`localStorage`) e vale nas próximas visitas.
- O tema é aplicado por um script curto no `<head>`, antes de a página pintar, então quem usa o escuro não vê um clarão branco ao carregar.
- Todo texto atende ao contraste WCAG AA (4,5:1) nos dois temas. Para isso, alguns tons do tema claro ficaram um pouco mais escuros que antes (`--ink-faint`, `--ink-muted`, `--accent-deep`, `--danger`, `--aviso`).

**Logo**
- A arte do logo é o arquivo [public/calculadoracr-logo.png](public/calculadoracr-logo.png), usado como `<img alt="calculadoraCR">` dentro do `<h1>`, no topo do app e na tela de login.
- Altura fluida: cerca de 56px no desktop e 36px no celular (`clamp()`).
- O contorno escuro da própria arte funciona nos dois temas, então o logo não muda com o tema.

**Outras**
- Login, cadastro e logout com email e senha. Cada usuário só acessa as próprias matérias.
- Layout responsivo e controles acessíveis (foco visível, `aria-label`, `aria-sort`).

## Tecnologias

- **C** (calculacr.c) compilado para **WebAssembly** com Emscripten.
- **JavaScript** puro (módulos ES), sem framework de interface.
- **Vite** 5 como servidor de desenvolvimento e empacotador.
- **Supabase** (`@supabase/supabase-js` 2) para autenticação e banco Postgres com Row Level Security.
- **SVG** feito à mão para o gráfico e **CSS** puro.

## Pré-requisitos

| Item | Versão | Para quê |
| --- | --- | --- |
| [Node.js](https://nodejs.org/) | 18 ou 20+ (testado com 20.20.2) | rodar o Vite |
| npm | vem com o Node (testado com 10.8.2) | instalar dependências |
| [Git](https://git-scm.com/) | qualquer versão recente | clonar o repositório |
| Projeto no [Supabase](https://supabase.com/) | plano gratuito basta | login e banco de dados |
| Navegador moderno | com suporte a WebAssembly | usar a aplicação |
| GCC | opcional | testar o C em modo nativo |
| [Emscripten](https://emscripten.org/) | opcional | só se você alterar o C e precisar recompilar o wasm |

O módulo wasm já vem compilado no repositório (`calculadora_cr.js` e `calculadora_cr.wasm`), então Emscripten e GCC **não** são necessários para rodar o projeto.

## Instalação e execução local

### 1. Clonar e instalar

```bash
git clone https://github.com/henriquegs5/calculadora-cr.git
cd calculadora-cr
npm install
```

### 2. Criar o banco

O schema completo está em [supabase/schema.sql](supabase/schema.sql): a tabela `materias`, a chave única `(user_id, nome, periodo)`, as regras de validação (as mesmas de `src/validacao.js`) e as políticas de RLS que fazem cada usuário ver e alterar só as próprias matérias.

1. Crie um projeto em [supabase.com](https://supabase.com) (o plano gratuito basta).
2. No painel do projeto, abra **SQL Editor** no menu lateral e clique em **New query**.
3. Cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**.
4. Confira em **Table Editor** se a tabela `materias` apareceu, com o selo de RLS ativo.

O script pode ser rodado de novo sem erro: a tabela só é criada se ainda não existir e as políticas são recriadas. Ele não apaga dados. Se a tabela já existir com outra estrutura, ela **não** é alterada.

O login por email e senha já vem ligado no Supabase (**Authentication → Sign In / Providers → Email**). Se a confirmação de email estiver ativa, cada conta nova precisa confirmar o email antes de entrar.

### 3. Configurar as variáveis de ambiente

Copie o modelo:

```bash
# Linux/macOS/Git Bash
cp env.example .env

# Windows (PowerShell ou cmd)
copy env.example .env
```

Preencha o `.env` com os dados do seu projeto, que ficam no painel do Supabase:

- **`VITE_SUPABASE_URL`**: a **Project URL**, em **Project Settings → Data API** (ou pelo botão **Connect** no topo do painel). Tem o formato `https://SEU_PROJETO.supabase.co`.
- **`VITE_SUPABASE_ANON_KEY`**: a chave **anon public**, em **Project Settings → API Keys**. Em projetos novos ela pode aparecer como **publishable key** (`sb_publishable_...`), que serve no mesmo lugar.

```env
VITE_SUPABASE_URL=https://SEU_PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=SUA_CHAVE_ANON_AQUI
```

Use a chave **anon/publishable**, nunca a `service_role`/secret: ela ignora o RLS e iria parar no código do navegador. A anon pode ficar no front-end porque quem protege os dados são as políticas de RLS do passo 2. O `.env` está no `.gitignore` e não deve ser commitado.

### 4. Iniciar

```bash
npm run dev
```

Abra **http://localhost:5173**. Na tela de login, clique em **Criar conta** e depois em **Entrar**. Dependendo da configuração do Supabase, pode ser preciso confirmar o email antes de entrar.

### Build de produção

```bash
npm run build     # gera a pasta dist/
npm run preview   # serve o build localmente para conferir
```

### Testar a lógica em C (opcional)

O arquivo [calculacr.c](calculacr.c) tem um `main()` com casos de teste que só compila fora do Emscripten. Ele imprime o resultado de cada caso no terminal, e os comentários no próprio código dizem o que esperar de cada linha:

```bash
gcc calculacr.c -o teste -lm
./teste          # no Windows: teste.exe
```

### Recompilar o wasm (opcional)

Só é necessário se você alterar o `calculacr.c`. Com o Emscripten instalado e ativado no terminal:

```bash
emcc calculacr.c -o calculadora_cr.js \
  -s EXPORTED_RUNTIME_METHODS='["ccall","allocateUTF8"]' \
  -s EXPORTED_FUNCTIONS='["_calcularTudo","_liberarMemoria","_free"]' \
  -O2
```

Isso substitui `calculadora_cr.js` e `calculadora_cr.wasm` na raiz do projeto. O nome do módulo exportado (`criarModuloCalculadora`) é o que [src/wasm.js](src/wasm.js) importa; se o comando mudar, confira se esse nome continua igual.

## Como usar

1. Entre na aplicação e clique em **Adicionar matéria**.
2. Preencha nome e período (peso e notas são opcionais) e clique em **Adicionar**. Dá para cadastrar várias seguidas.
3. As notas podem ser lançadas depois, pelo lápis na linha da matéria.

**Exemplo.** Período 1, duas matérias:

| Matéria | Peso | P1 | P2 | PF | Média final | Situação |
| --- | --- | --- | --- | --- | --- | --- |
| Cálculo 2 | 4 | 8,0 | 6,0 | (desabilitada) | 7,0 | aprovado |
| Física 1 | 3 | 5,0 | 5,5 | 7,5 | 6,4 | aprovado |

- Cálculo 2: parcial `(8+6)/2 = 7,00`. Como é `>= 7`, a PF é dispensada.
- Física 1: parcial `5,25` (abaixo de 7), então entra a PF: `(5,25+7,5)/2 = 6,375`, que arredonda para 6,4.
- CR do período 1 = `(7,0×4 + 6,4×3) / 7` = **6,74**. Como é o único período, o CR geral e o acumulado também são 6,74.

Exemplo de empate: P1 = 8,8 e P2 = 8,9 dão média `8,85`. A linha mostra setas para escolher 8,8 ou 8,9. Sem escolha, a média continua 8,85.

Os valores do exemplo foram calculados à mão a partir das regras do código, não copiados da tela.

## Estrutura de pastas

```
calculadora-cr/
├── calculacr.c            lógica de cálculo (médias, PF, arredondamento, CRs) em C
├── calculadora_cr.js      "glue code" gerado pelo Emscripten (não editar à mão)
├── calculadora_cr.wasm    módulo C compilado
├── index.html             esqueleto da página (tela de login e app)
├── public/
│   └── calculadoracr-logo.png  arte do logo, PNG 1600×279 transparente (servida como /calculadoracr-logo.png)
├── main.js                ponto de entrada: liga eventos, autenticação e store à interface
├── styles.css             todo o CSS
├── vite.config.js         configuração do Vite (trata o .wasm como arquivo estático)
├── package.json           dependências e scripts (dev, build, preview)
├── env.example            modelo do arquivo .env
├── supabase/
│   └── schema.sql         tabela materias, chave única e políticas de RLS (rodar no SQL Editor)
├── src/
│   ├── wasm.js            ponte JS ↔ wasm (aloca e libera memória, chama calcularTudo)
│   ├── formato.js         conversão JS ↔ texto do C, formatação numérica, regras de PF e aprovação
│   ├── validacao.js       validação dos dados antes de ir para o wasm e para o banco
│   ├── supabase.js        CRUD de matérias no Supabase
│   ├── auth.js            login, cadastro, logout e sessão
│   ├── store.js           estado em memória, chamadas ao wasm, ordenação e estatísticas
│   ├── render.js          construção do DOM (sem rede e sem estado de negócio)
│   ├── grafico.js         gráfico de evolução do CR: SVG, leitura, pílulas de referência e interação
│   ├── tema.js            tema claro/escuro: botão, troca animada, escolha salva e sistema
│   └── motion/
│       ├── index.js       preferências de movimento, laço de quadros e registro do que já animou
│       ├── revelar.js     revelação única ao rolar e gatilho "quando visível"
│       ├── contar.js      contagem e interpolação dos números dos KPIs
│       ├── ponteiro.js    ímã, tilt, realce e o aperto com mola do anel e do logo (por delegação)
│       ├── fumaca.js      sopro de fumaça em canvas no clique do cartão do gráfico
│       └── fixo.js        detecção do cabeçalho de período preso no topo
├── dist/                  build de produção (gerado, fora do git)
└── node_modules/          dependências instaladas (fora do git)
```

### Contrato entre JS e C

O JS envia uma linha por matéria, valores ausentes como `nan`:

```
nome,peso,p1,p2,pf,periodo,media_ajustada
```

O C devolve:

```
nome,peso,p1,p2,pf,periodo,mediafinal,status   (uma por matéria, na mesma ordem)
CR_GERAL,<valor>
CR_PERIODO,<período>,<valor>                   (períodos em ordem crescente)
CR_ACUMULADO,<período>,<valor>                 (períodos em ordem crescente)
```

Por isso o nome da matéria não pode ter vírgula nem quebra de linha. O limite de 20 períodos (0 a 19) também vem do C (`MAX_PERIODOS`).

## Animações e acessibilidade

O movimento existe para deixar claras as mudanças de estado (matéria nova, matéria excluída, painel abrindo), nunca para competir com os números. Não há biblioteca de animação: tudo usa CSS, `requestAnimationFrame` e APIs nativas do navegador.

**Módulo de movimento** ([src/motion/index.js](src/motion/index.js))
- Acompanha em tempo real duas preferências do sistema: `prefers-reduced-motion` e se o dispositivo tem mouse (`(hover: hover) and (pointer: fine)`). Se o usuário muda a configuração com a página aberta, a interface reage na hora. O estado também fica no `<html>` como `data-movimento` e `data-ponteiro`.
- Tem um laço único de `requestAnimationFrame`, compartilhado pelos efeitos de ponteiro, que para sozinho quando nada está animando.
- Guarda, fora do DOM, o que já foi animado e os valores anteriores. Como o painel de estatísticas é reconstruído a cada nota salva, a regra é:
  - efeitos únicos (revelar, contar, desenhar) tocam **uma vez por sessão**;
  - um número que mudou depois de salvar **vai do valor anterior para o novo**, sem recomeçar do zero;
  - ao sair da conta, o registro é zerado.

**Temas** (em [styles.css](styles.css)): toda cor vem de tokens no `:root` (tema claro) e em `:root[data-tema="escuro"]`. Nenhum componente tem cor própria fora deles. A troca pelo botão usa `document.startViewTransition`: um círculo nasce no botão e cresce até cobrir a tela (460ms). Sem View Transitions, ou com movimento reduzido, a troca é instantânea com um esmaecimento de cores de 150ms.

**Tokens de movimento** (em `:root` de [styles.css](styles.css)): durações `--dur-fast` (140ms), `--dur-base` (260ms) e `--dur-slow` (460ms); curvas `--ease-out` (entradas), `--ease-in-out` (saídas) e `--ease-press` (leve overshoot, só na soltura de um toque).

**Efeitos com o mouse** ([src/motion/ponteiro.js](src/motion/ponteiro.js); só com mouse e sem movimento reduzido)

| Efeito | Onde | Como |
| --- | --- | --- |
| Ímã (até 6px, volta suave) | só o botão "Adicionar matéria" | propriedade `translate`, que não interfere no aperto do clique |
| Tilt 3D (até 12°, perspectiva 800px, sobe para 102%) | os 5 KPIs | `transform` escrito no laço de quadros, volta suave ao sair |
| Tilt de brinquedo (até 18°, sobe para 108%) | o anel de CR | mesma técnica, com volta por mola: passa um pouco do repouso e assenta |
| Tilt do logo (até 12°, sobe para 106%) | o logo do topo | mesma técnica, com volta por mola |
| Realce que segue o cursor | cartão do gráfico, KPIs e anel (nos KPIs e no anel ele faz o papel de brilho do tilt) | `::before` com gradiente radial, posição em `--mx`/`--my`, só a opacidade transiciona |
| Hover | linhas das tabelas (fundo), itens dos rankings (2px para a direita), selos e links (cor) | CSS |

**Aperto** (mouse e toque; [src/motion/ponteiro.js](src/motion/ponteiro.js))
- Anel de CR: ao pressionar, amassa para 92% e volta com uma mola amortecida (duas pequenas sobras, até 700ms). O brilho do arco pulsa uma vez e o número treme 1–2px. O arco não é preenchido de novo nem o número é recontado.
- Logo: o mesmo, mais discreto (95%).
- No toque, um toque rápido já mostra o amasso inteiro.

Tabelas, linhas, gráfico e rankings nunca recebem tilt nem ímã. Os listeners ficam em elementos que não são recriados: delegação no `#app` para tilt, realce e toda a interação do gráfico, e um listener direto no botão do ímã, que é fixo no `index.html`. Se o usuário ligar "reduzir movimento" ou passar a usar toque, os efeitos são desligados na hora, com listeners removidos e estilos limpos.

**Efeitos ao rolar e ao carregar**
- **Revelação** ([src/motion/revelar.js](src/motion/revelar.js)): cabeçalho, cartão do gráfico, cada KPI, cada ranking e cada período (ou o bloco consolidado) entram uma vez por sessão, com fade e 14px de subida, escalonados de 50 em 50ms, quando chegam na tela (IntersectionObserver). O elemento só começa escondido se o script adicionar a classe `revelar-pendente`. Sem JS ou sem IntersectionObserver, tudo aparece normalmente.
- **Entrada do gráfico** (uma vez por sessão, junto com a revelação do cartão): as duas linhas se revelam da esquerda para a direita com `clip-path` animado (900ms), o que funciona igual na linha tracejada. Cada ponto surge, crescendo do zero, quando o recorte passa por ele. Ligar e desligar séries depois, ou salvar uma nota, só faz fade.
- **Interação do gráfico:**
  - A linha vertical do período ativo desliza suavemente de um período ao outro.
  - Os pontos ativos crescem.
  - A troca de texto da leitura faz um fade de 140ms.
  - O clique no cartão solta um sopro de fumaça ([src/motion/fumaca.js](src/motion/fumaca.js)): 18 a 28 manchas macias (gradiente radial pré-desenhado, sem `filter: blur` por quadro) que se afastam desacelerando, sobem um pouco, balançam de lado, crescem 1,5–2,5× e somem em 1,2–1,6s. Cliques seguidos se acumulam, até 120 partículas. É um único `<canvas>` por trás das linhas e textos, recortado nos cantos do cartão, com `devicePixelRatio` limitado a 2. Ele é movido para o cartão novo a cada nota salva (nunca duplicado) e acompanha o tamanho por ResizeObserver. Sem fumaça no ar, o canvas fica limpo e nenhum quadro é desenhado. As cores vêm do tema: teal fraco no claro, névoa teal/branca no escuro.
- **Contagem dos KPIs** ([src/motion/contar.js](src/motion/contar.js)): os números sobem a partir do zero uma vez (700ms) quando aparecem. Depois de salvar uma nota, só os que mudaram vão do valor anterior ao novo. O formato é o do painel: vírgula decimal e sinal na variação do CR.
- **Cabeçalho do período fixo** ([src/motion/fixo.js](src/motion/fixo.js)): ao rolar, o cabeçalho de cada período gruda no topo. Enquanto está preso, ganha fundo translúcido com desfoque e uma sombra suave. Um sentinela de 1px observado por IntersectionObserver decide quando, sem nenhum listener de scroll lendo layout.

**Outros movimentos**
- Matéria nova (só as adicionadas depois do carregamento, nunca ao abrir ou logar): entra e recebe um destaque de fundo que some em menos de 500ms. Matéria excluída: recolhe antes de sair.
- O número do CR geral vai do valor anterior ao novo, e o anel preenche suavemente.
- No gráfico, séries entram e saem com fade, e a guia de uma pílula aparece em 150ms.
- O painel de cadastro abre deslizando levemente.

**Movimento reduzido** (`prefers-reduced-motion: reduce`)
- Sem ímã, tilt, realce e deslocamento de hover.
- A revelação vira um fade de no máximo 150ms, sem subir e sem escalonamento.
- No gráfico, as linhas entram com fade de 150ms em vez de se revelar. A linha vertical pula direto para o período, sem deslizar. O clique dá um tom suave de 300ms no cartão em vez da fumaça.
- Anel: o aperto vira só um pulso do brilho, sem amassar. Logo: parado.
- Troca de tema: instantânea, com esmaecimento de 150ms.
- Os KPIs e o CR geral mostram o valor final direto, sem contagem.
- Nada se desloca, escala ou gira. O conteúdo continua todo visível e funcional.
- O esqueleto de carregamento e o spinner ficam parados.
- A mudança vale ao vivo, sem recarregar a página.

**Toque** (`hover: none`)
- Sem ímã, tilt e realce.
- Botões, links de visão e "Ver como tabela" encolhem levemente (97%) ao serem pressionados.
- Revelação, contagem, entrada do gráfico e cabeçalho fixo continuam iguais.
- No gráfico, tocar seleciona e fixa o período, e tocar uma pílula a seleciona. A fumaça é a mesma do mouse.
- Tocar o anel ou o logo faz o aperto com mola.

**Dependências:** nenhuma dependência nova foi adicionada para as animações.

## Problemas comuns

**Tela em branco ou erro `supabaseUrl is required` no console.** O `.env` não existe ou está sem valores. Crie-o a partir do `env.example` e **reinicie** o `npm run dev` (o Vite só lê o `.env` ao iniciar).

**`Erro ao listar materias` ou `relation "public.materias" does not exist`.** A tabela não foi criada. Rode [supabase/schema.sql](supabase/schema.sql) no SQL Editor do Supabase (passo 2 da instalação).

**Criei a conta, mas não consigo entrar.** O Supabase provavelmente exige confirmação por email. Confirme pelo link recebido ou desative a confirmação em Authentication, nas configurações do projeto.

**Porta 5173 ocupada.** O Vite sobe na próxima porta livre e mostra o endereço no terminal. Para fixar outra porta: `npm run dev -- --port 3000`.

**`npm install` falha ou o Vite não inicia.** Confira `node -v`: precisa ser 18 ou 20+. Apague `node_modules` e rode `npm install` de novo.

**`Falha ao carregar o wasm` ou erro 404 em `calculadora_cr.wasm`.** Confirme que `calculadora_cr.js` e `calculadora_cr.wasm` estão na raiz do projeto, lado a lado. Se recompilou, os dois precisam ser regenerados juntos.

**O campo PF está desabilitado.** É esperado: ele só habilita quando P1 e P2 estão preenchidas e a parcial é menor que 7.

**Uma matéria cadastrada com nome e período iguais dá erro.** A tabela tem chave única `(user_id, nome, periodo)`. Use outro nome ou período.

## Contribuindo

1. Faça um fork e crie uma branch para a sua mudança.
2. Rode `npm run dev` e teste no navegador. Se mexer no C, rode também o teste nativo.
3. Atualize este README junto com a mudança (funcionalidades, fórmula, comandos ou estrutura de pastas). As regras de trabalho estão em [CLAUDE.md](CLAUDE.md).
4. Abra um pull request descrevendo o que mudou e por quê.

## Licença

O repositório não tem arquivo de licença, então nenhuma licença foi definida. Antes de reutilizar ou redistribuir o código, fale com o autor.
