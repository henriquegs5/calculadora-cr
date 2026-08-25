# calculadora-cr

Uma calculadora de Coeficiente de Rendimento (CR) acadêmico: cadastre suas matérias por
período, lance as notas conforme elas saem e acompanhe a evolução do seu CR — geral, por
período e acumulado — em tempo real, com gráfico, rankings e simulação de arredondamento.

Multiusuário, com login por email/senha. Cada pessoa só vê e edita as próprias matérias.

## Por que existe

Faculdades calculam o CR com regras específicas (média parcial, dispensa de PF, arredondamento
com empate) que variam de instituição para instituição, e planilha manual cansa rápido depois
do terceiro período. Este projeto automatiza a conta, mas devolve ao usuário exatamente as
decisões que são delicadas: quando um empate de arredondamento (ex.: 8,85) some para um lado
ou outro, quem decide é a instituição do usuário, não o software — por isso a interface pede
essa escolha explicitamente ao invés de arredondar sozinha.

## Funcionalidades

- **Cadastro de matérias** por nome, período, peso e notas (P1, P2, PF) — só nome e período
  são obrigatórios.
- **PF condicional**: o campo só habilita quando a média parcial `(P1+P2)/2` fica abaixo de 7,
  e a interface avisa o motivo quando ele está desabilitado.
- **Edição inline**, direto na linha da matéria, sem modal.
- **Empate de arredondamento**: quando a segunda casa decimal da média é exatamente `5`
  (ex.: 8,85), o sistema não decide por conta própria — mostra setas para o usuário escolher
  entre o piso (8,8) e o teto (8,9). Mexer em qualquer nota depois descarta a escolha.
- **CR geral, por período e acumulado**, recalculados a cada mudança.
- **Painel de estatísticas**: gráfico de evolução do CR (SVG, sem bibliotecas), ranking das
  melhores médias e melhores períodos, e um resumo (matérias concluídas, aprovadas sem PF,
  pendentes, variação do CR).
- **Visão consolidada**, com todas as matérias de todos os períodos em uma lista só.
- **Ordenação** por P1, P2, PF ou média, com estado independente por período.
- Interface acessível (foco visível, `aria-label`, `aria-sort`, `disabled` reais) e responsiva.

## Como funciona (visão geral)

```
┌─────────────┐      ┌──────────────┐      ┌────────────────────┐
│  Interface   │ ───► │  store.js    │ ───► │  calculadora_cr.wasm │
│ (DOM puro)   │ ◄─── │ (orquestra)  │ ◄─── │  (módulo em C)       │
└─────────────┘      └──────┬───────┘      └────────────────────┘
                             │
                             ▼
                      ┌──────────────┐
                      │   Supabase   │
                      │ (auth + BD)  │
                      └──────────────┘
```

Toda a **lógica de cálculo** (média parcial, regra da PF, arredondamento, CR por período e
acumulado) mora em um módulo escrito em **C**, compilado para **WebAssembly**. O JavaScript
nunca reimplementa essa conta — ele só serializa as matérias em texto, manda para o wasm, e
interpreta o resultado que volta. Isso garante que o cálculo é sempre o mesmo, testável
isoladamente do lado do C, e rápido mesmo com muitas matérias.

O **Supabase** guarda as matérias por usuário (com Row Level Security: cada pessoa só acessa
as próprias linhas) e cuida da autenticação. O cálculo em si sempre roda sobre o estado em
memória do navegador, então simulações ("e se eu tirar 8 na PF?") são instantâneas, sem ida e
volta ao banco.

## Rodando localmente

### Pré-requisitos

- [Node.js](https://nodejs.org/) 18+
- Uma conta e um projeto no [Supabase](https://supabase.com/) (gratuito)
- (Só se for recompilar o C) [Emscripten](https://emscripten.org/)

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar o Supabase

Crie um projeto no Supabase e, no editor SQL, crie a tabela de matérias com RLS:

```sql
create table public.materias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  periodo int not null,
  peso int not null default 1,
  p1 numeric(4,2),
  p2 numeric(4,2),
  pf numeric(4,2),
  media_ajustada numeric(4,2) check (media_ajustada is null or (media_ajustada between 0 and 10)),
  unique (user_id, nome, periodo)
);

alter table public.materias enable row level security;

create policy "usuário vê só as próprias matérias"
  on public.materias for select using (auth.uid() = user_id);
create policy "usuário insere só para si"
  on public.materias for insert with check (auth.uid() = user_id);
create policy "usuário atualiza só as próprias"
  on public.materias for update using (auth.uid() = user_id);
create policy "usuário deleta só as próprias"
  on public.materias for delete using (auth.uid() = user_id);
```

Depois, copie `env.example` para `.env` e preencha com os dados do seu projeto
(**Project Settings → API** no painel do Supabase):

```bash
cp env.example .env
```

```
VITE_SUPABASE_URL=https://SEU_PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=SUA_CHAVE_ANON_AQUI
```

O `.env` nunca deve ser commitado — já está no `.gitignore`.

### 3. Rodar em desenvolvimento

```bash
npm run dev
```

Abre em `http://localhost:5173` (ou a porta que o Vite indicar). Crie uma conta na tela de
login (o Supabase pode exigir confirmação por email, dependendo da configuração do projeto).

### 4. Build de produção

```bash
npm run build   # gera a pasta dist/
npm run preview # serve o build localmente, para testar antes de publicar
```

O módulo wasm já vem compilado no repositório (`calculadora_cr.js` + `calculadora_cr.wasm`),
então não é preciso ter o Emscripten instalado só para rodar o projeto.

## Recompilando o C (opcional)

O código-fonte do módulo de cálculo está em `calculacr.c`. Só é preciso recompilar se você
alterar essa lógica.

**Testar nativamente** (fora do wasm, útil para depurar a lógica em si):

```bash
gcc calculacr.c -o teste -lm
./teste
```

O próprio arquivo tem um `main()` com casos de teste (parcial, empate, arredondamento,
aprovação por PF etc.) que só compila fora do Emscripten.

**Compilar para WebAssembly**, com o [Emscripten](https://emscripten.org/docs/getting_started/downloads.html)
instalado e o `emsdk` ativado no terminal:

```bash
emcc calculacr.c -o calculadora_cr.js \
  -s EXPORTED_RUNTIME_METHODS='["ccall","allocateUTF8"]' \
  -s EXPORTED_FUNCTIONS='["_calcularTudo","_liberarMemoria","_free"]' \
  -O2
```

Isso gera `calculadora_cr.js` (o "glue code" que carrega o `.wasm` e expõe funções chamáveis
do JS) e `calculadora_cr.wasm` (o binário compilado). Os dois substituem os arquivos
equivalentes na raiz do projeto.

## Arquitetura do código

```
calculacr.c            lógica de cálculo do CR, compilada para wasm
calculadora_cr.js       "glue code" gerado pelo Emscripten (não editar à mão)
calculadora_cr.wasm     binário wasm compilado
index.html              esqueleto da página (login + app)
main.js                 ponto de entrada: liga eventos, auth e store à interface
styles.css              todo o CSS do projeto
src/
  wasm.js               ponte para o módulo C (aloca/libera memória, chama calcularTudo)
  formato.js             serialização JS ↔ C (puro), formatação numérica, regra de PF/aprovação
  validacao.js           validação de dados antes de mandar pro wasm ou pro banco
  supabase.js            CRUD de matérias (Supabase)
  auth.js                autenticação (login, cadastro, logout, sessão)
  store.js               estado em memória + orquestração (liga wasm, supabase e a UI)
  render.js              construção do DOM — módulo puro, sem rede e sem estado
```

### O contrato entre JS e C

O JS manda uma linha de texto por matéria, separada por `\n`, com valores ausentes como
`nan`:

```
nome,peso,p1,p2,pf,periodo,media_ajustada
```

O C devolve:

```
nome,peso,p1,p2,pf,periodo,mediafinal,status   (uma por matéria, mesma ordem da entrada)
CR_GERAL,<valor>
CR_PERIODO,<período>,<valor>                   (períodos em ordem crescente)
CR_ACUMULADO,<período>,<valor>                 (períodos em ordem crescente)
```

`status` é um de `SEM_NOTAS`, `PARCIAL`, `AGUARDANDO_PF` ou `FINAL`.

### Regras de cálculo (no C, não reimplementadas em JS)

- **Média parcial**: `(P1 + P2) / 2`.
- **Dispensa de PF**: se a parcial for **≥ 7**, a média final é a própria parcial — a PF nem
  entra na conta. Caso contrário, a final é `(parcial + PF) / 2`.
- **Arredondamento**: a média final tem 1 casa decimal.
  - segunda casa `< 5` → desce (6,43 → 6,4)
  - segunda casa `> 5` → sobe (4,96 → 5,0)
  - segunda casa `== 5` → **empate**: instituições diferentes resolvem isso de formas
    diferentes (o CEFET, por exemplo, faz 8,85 → 8,8 mas 9,75 → 9,8), então quem decide é o
    usuário. Sem escolha feita, o valor cheio (8,85) é o que vale — inclusive para fins de
    aprovação.
- **CR acumulado no período N** = média ponderada por peso de todas as matérias com
  `período ≤ N`.
- O `status` deriva só das notas lançadas; arredondar ou ajustar a média nunca fecha uma
  matéria que ainda está pendente.

Essas regras existem só em `calculacr.c`. O JavaScript faz ordenação, formatação de texto,
ranking e o gráfico — nunca reimplementa a conta.

## Stack

- [Vite](https://vitejs.dev/) + JavaScript vanilla (ES modules), sem framework de UI
- [Supabase](https://supabase.com/) para autenticação e banco (Postgres + Row Level Security)
- **C compilado para WebAssembly** (via [Emscripten](https://emscripten.org/)) para o cálculo
- SVG puro para o gráfico (sem biblioteca de charts)

## Segurança

- Row Level Security no Supabase: cada usuário só lê/escreve as próprias matérias, garantido
  pelo banco — não só pela aplicação.
- Nenhum dado do usuário é inserido como HTML (`textContent` em todo lugar); os únicos SVGs
  com `innerHTML`-like são ícones fixos do próprio código.
- `.env` com as chaves do Supabase nunca é commitado.
