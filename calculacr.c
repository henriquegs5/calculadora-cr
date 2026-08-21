#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#else
#define EMSCRIPTEN_KEEPALIVE
#endif

// p1, p2 e pf usam NAN como sentinela de "nota ainda não digitada".
// media_ajustada usa NAN para "sem escolha do usuário" -- só é consultada
// quando a média cai num empate exato (segunda decimal == 5).
// o JS deve mandar o texto "nan" no lugar do número quando o campo estiver vazio.
typedef struct materia {
    char nome[100];
    int peso;
    float p1;
    float p2;
    float pf;
    float media_ajustada;
    float mediafinal;  // já arredondada; pode ser parcial ou final, depende do status
    char status[24];   // "SEM_NOTAS" | "PARCIAL" | "AGUARDANDO_PF" | "FINAL"
    int periodo;
} Materia;

// BUFFER DINÂMICO (para montar a string de saída sem tamanho fixo)

typedef struct {
    char *dados;
    size_t tamanho;
    size_t capacidade;
} Buffer;

static void bufferInit(Buffer *b) {
    b->capacidade = 1024;
    b->dados = malloc(b->capacidade);
    b->dados[0] = '\0';
    b->tamanho = 0;
}

static void bufferAppend(Buffer *b, const char *texto) {
    size_t len = strlen(texto);
    if (b->tamanho + len + 1 > b->capacidade) {
        while (b->tamanho + len + 1 > b->capacidade) {
            b->capacidade *= 2;
        }
        b->dados = realloc(b->dados, b->capacidade);
    }
    memcpy(b->dados + b->tamanho, texto, len + 1);
    b->tamanho += len;
}

// REGRAS DE CÁLCULO ->

// ARREDONDAMENTO DA MÉDIA
//
// A média oficial tem 1 casa decimal. Partindo do valor com 2 casas:
//   segunda decimal < 5  -> desce   (6,43 -> 6,4)
//   segunda decimal > 5  -> sobe    (4,96 -> 5,0)
//   segunda decimal == 5 -> empate: instituições não seguem regra fixa
//                           (o CEFET fez 8,85 -> 8,8 mas 9,75 -> 9,8),
//                           então quem decide é o usuário via media_ajustada.
//                           Sem escolha, mantém o valor cheio (8,85).

// Trunca para 2 casas: é desse valor que a regra de 1 casa parte.
float duasCasas(float v) {
    return roundf(v * 100.0f) / 100.0f;
}

// 1 se a média empata exatamente na metade (x,x5)
int ehEmpate(float media2) {
    int centavos = (int)lroundf(fabsf(media2) * 100.0f);
    return (centavos % 10) == 5;
}

float arredondaMedia(float mediaBruta, float mediaAjustada) {
    if (isnan(mediaBruta)) return NAN;

    float media2 = duasCasas(mediaBruta);

    if (!ehEmpate(media2)) {
        return roundf(media2 * 10.0f) / 10.0f;
    }

    // empate: usa a escolha do usuário se houver, senão mantém as 2 casas
    if (!isnan(mediaAjustada)) return mediaAjustada;
    return media2;
}

// média parcial com o que já foi digitado:
// nenhuma nota -> NAN | só uma das duas -> ela mesma | as duas -> média simples
float calculaMediaParcial(float p1, float p2) {
    int temP1 = !isnan(p1);
    int temP2 = !isnan(p2);

    if (temP1 && temP2) return (p1 + p2) / 2;
    if (temP1) return p1;
    if (temP2) return p2;
    return NAN;
}

// decide o valor atual da matéria e o status, sem exigir notas completas.
// mediaOut sai já arredondada; statusOut recebe o texto (buffer do chamador).
// O status vem SEMPRE das notas: arredondar ou ajustar não fecha uma matéria
// que ainda espera nota.
void calculaMediaFinal(float p1, float p2, float pf, float mediaAjustada,
                       float *mediaOut, char *statusOut) {
    int temP1 = !isnan(p1);
    int temP2 = !isnan(p2);
    int temPf = !isnan(pf);

    float parcial = calculaMediaParcial(p1, p2);

    if (isnan(parcial)) {
        *mediaOut = NAN;
        strcpy(statusOut, "SEM_NOTAS");
        return;
    }

    if (!(temP1 && temP2)) {
        // só p1 ou só p2 até agora
        *mediaOut = arredondaMedia(parcial, mediaAjustada);
        strcpy(statusOut, "PARCIAL");
        return;
    }

    // p1 e p2 completos: já dá pra avaliar a regra do >= 7
    if (parcial >= 7) {
        *mediaOut = arredondaMedia(parcial, mediaAjustada);
        strcpy(statusOut, "FINAL");
        return;
    }

    // parcial < 7: precisa de PF
    if (!temPf) {
        *mediaOut = arredondaMedia(parcial, mediaAjustada);
        strcpy(statusOut, "AGUARDANDO_PF");
        return;
    }

    *mediaOut = arredondaMedia((parcial + pf) / 2, mediaAjustada);
    strcpy(statusOut, "FINAL");
}

// preenche mediafinal e status de cada matéria do array
void processarMedias(Materia materias[], int qtd) {
    for (int i = 0; i < qtd; i++) {
        calculaMediaFinal(
            materias[i].p1, materias[i].p2, materias[i].pf,
            materias[i].media_ajustada,
            &materias[i].mediafinal, materias[i].status
        );
    }
}

// CR geral: média ponderada das matérias pelo peso.
// considera notas parciais (PARCIAL, AGUARDANDO_PF) com o valor que já existe --
// importante pro simulador, que precisa refletir o impacto de uma nota em tempo real.
// só SEM_NOTAS é excluído, porque não tem nenhum valor pra usar na soma.
float calculaCR(Materia materias[], int qtd) {
    float somaNotas = 0;
    int somaPesos = 0;
    for (int i = 0; i < qtd; i++) {
        if (isnan(materias[i].mediafinal)) continue;
        somaPesos += materias[i].peso;
        somaNotas += materias[i].mediafinal * materias[i].peso;
    }
    if (somaPesos == 0) return NAN;
    return somaNotas / somaPesos;
}

// CR de um período específico: mesma lógica, mas filtrando por período
float calculaCRPeriodo(Materia materias[], int qtd, int periodo) {
    float somaNotas = 0;
    int somaPesos = 0;
    for (int i = 0; i < qtd; i++) {
        if (materias[i].periodo != periodo) continue;
        if (isnan(materias[i].mediafinal)) continue;
        somaPesos += materias[i].peso;
        somaNotas += materias[i].mediafinal * materias[i].peso;
    }
    if (somaPesos == 0) return NAN;
    return somaNotas / somaPesos;
}

// CR acumulado até um período: mesma fórmula do CR geral, mas considerando
// só as matérias até aquele ponto do curso. Único ajuste é o filtro (<= em
// vez de ==), o que dá a trajetória do CR ao longo do curso.
float calculaCRAcumulado(Materia materias[], int qtd, int periodo) {
    float somaNotas = 0;
    int somaPesos = 0;
    for (int i = 0; i < qtd; i++) {
        if (materias[i].periodo > periodo) continue;
        if (isnan(materias[i].mediafinal)) continue;
        somaPesos += materias[i].peso;
        somaNotas += materias[i].mediafinal * materias[i].peso;
    }
    if (somaPesos == 0) return NAN;
    return somaNotas / somaPesos;
}

#define MAX_PERIODOS 20  // assume que ninguém vai ter mais que 20 períodos

int listaPeriodosDistintos(Materia materias[], int qtd, int periodosOut[]) {
    int visto[MAX_PERIODOS] = {0};  // tudo começa em 0 (não visto)
    int qtdPeriodos = 0;

    for (int i = 0; i < qtd; i++) {
        int p = materias[i].periodo;

        if (p >= 0 && p < MAX_PERIODOS && !visto[p]) {
            visto[p] = 1;
            periodosOut[qtdPeriodos++] = p;
        }
    }

    return qtdPeriodos;
}

// ordena os períodos em ordem crescente. Insertion sort porque a lista é
// minúscula (no máximo MAX_PERIODOS itens) -- qsort aqui seria overhead.
void ordenaCrescente(int v[], int n) {
    for (int i = 1; i < n; i++) {
        int atual = v[i];
        int j = i - 1;
        while (j >= 0 && v[j] > atual) {
            v[j + 1] = v[j];
            j--;
        }
        v[j + 1] = atual;
    }
}

// PARSING DO CSV DE ENTRADA
// Formato esperado por linha: nome,peso,p1,p2,pf,periodo,media_ajustada
// p1, p2, pf e media_ajustada podem vir com o texto "nan" quando ausentes
// (sscanf com %f entende "nan" nativamente e produz um NAN de verdade)

int contaLinhas(const char *conteudo) {
    if (conteudo == NULL || strlen(conteudo) == 0)
        return 0;
    int qtd = 0;
    const char *p = conteudo;
    while (*p) {
        if (*p == '\n') qtd++;
        p++;
    }
    if (conteudo[strlen(conteudo) - 1] != '\n')
        qtd++;
    return qtd;
}

// faz o parsing do CSV de entrada para um array de Materia já alocado.
// retorna a quantidade de linhas efetivamente lidas com sucesso.
int parseCSV(const char *conteudo, Materia materias[], int qtdMax) {
    int qtdLidas = 0;
    const char *linhaAtual = conteudo;

    while (linhaAtual != NULL && *linhaAtual != '\0' && qtdLidas < qtdMax) {
        int lidos = sscanf(linhaAtual, "%99[^,],%d,%f,%f,%f,%d,%f",
                            materias[qtdLidas].nome,
                            &materias[qtdLidas].peso,
                            &materias[qtdLidas].p1,
                            &materias[qtdLidas].p2,
                            &materias[qtdLidas].pf,
                            &materias[qtdLidas].periodo,
                            &materias[qtdLidas].media_ajustada);

        if (lidos == 7) {
            qtdLidas++;
        }
        // linhas malformadas (lidos != 7) são silenciosamente ignoradas

        const char *proxima = strchr(linhaAtual, '\n');
        if (proxima == NULL) break;
        linhaAtual = proxima + 1;
    }

    return qtdLidas;
}

// FUNÇÃO PRINCIPAL EXPOSTA AO JS
// Recebe o CSV de entrada e devolve uma string CSV de saída com:
//   - uma linha por matéria: nome,peso,p1,p2,pf,periodo,mediafinal,status
//   - uma linha CR_GERAL,<valor>
//   - uma linha CR_PERIODO,<periodo>,<valor> para cada período distinto
// campos numéricos ausentes saem como "nan" (texto) em vez de número

EMSCRIPTEN_KEEPALIVE
char* calcularTudo(const char *csvEntrada) {
    int qtdMax = contaLinhas(csvEntrada);
    if (qtdMax == 0) {
        char *vazio = malloc(1);
        vazio[0] = '\0';
        return vazio;
    }

    Materia *materias = malloc(qtdMax * sizeof(Materia));
    int qtd = parseCSV(csvEntrada, materias, qtdMax);

    processarMedias(materias, qtd);

    Buffer saida;
    bufferInit(&saida);

    char linha[256];

    // linhas de matérias com mediafinal e status calculados
    for (int i = 0; i < qtd; i++) {
        char p1Str[16], p2Str[16], pfStr[16], mediaStr[16];
        snprintf(p1Str, sizeof(p1Str), isnan(materias[i].p1) ? "nan" : "%.2f", materias[i].p1);
        snprintf(p2Str, sizeof(p2Str), isnan(materias[i].p2) ? "nan" : "%.2f", materias[i].p2);
        snprintf(pfStr, sizeof(pfStr), isnan(materias[i].pf) ? "nan" : "%.2f", materias[i].pf);
        snprintf(mediaStr, sizeof(mediaStr), isnan(materias[i].mediafinal) ? "nan" : "%.2f", materias[i].mediafinal);

        snprintf(linha, sizeof(linha), "%s,%d,%s,%s,%s,%d,%s,%s\n",
                  materias[i].nome,
                  materias[i].peso,
                  p1Str, p2Str, pfStr,
                  materias[i].periodo,
                  mediaStr,
                  materias[i].status);
        bufferAppend(&saida, linha);
    }

    // CR geral
    float crGeral = calculaCR(materias, qtd);
    if (isnan(crGeral)) {
        bufferAppend(&saida, "CR_GERAL,nan\n");
    } else {
        snprintf(linha, sizeof(linha), "CR_GERAL,%.2f\n", crGeral);
        bufferAppend(&saida, linha);
    }

    // CR por período e CR acumulado.
    // Os períodos saem ordenados: o gráfico da evolução do CR depende disso
    // para ligar os pontos na sequência certa.
    int *periodos = malloc(qtd * sizeof(int));
    int qtdPeriodos = listaPeriodosDistintos(materias, qtd, periodos);
    ordenaCrescente(periodos, qtdPeriodos);

    for (int i = 0; i < qtdPeriodos; i++) {
        float crPeriodo = calculaCRPeriodo(materias, qtd, periodos[i]);
        if (isnan(crPeriodo)) {
            snprintf(linha, sizeof(linha), "CR_PERIODO,%d,nan\n", periodos[i]);
        } else {
            snprintf(linha, sizeof(linha), "CR_PERIODO,%d,%.2f\n", periodos[i], crPeriodo);
        }
        bufferAppend(&saida, linha);
    }

    for (int i = 0; i < qtdPeriodos; i++) {
        float crAcum = calculaCRAcumulado(materias, qtd, periodos[i]);
        if (isnan(crAcum)) {
            snprintf(linha, sizeof(linha), "CR_ACUMULADO,%d,nan\n", periodos[i]);
        } else {
            snprintf(linha, sizeof(linha), "CR_ACUMULADO,%d,%.2f\n", periodos[i], crAcum);
        }
        bufferAppend(&saida, linha);
    }

    free(periodos);
    free(materias);

    return saida.dados; // o JS deve chamar liberarMemoria() nesse ponteiro depois de usar
}

// o JS aloca strings dentro do heap do wasm (ex: via allocateUTF8) e também
// recebe ponteiros alocados aqui (calcularTudo). ambos precisam ser liberados
// manualmente para não gerar memory leak dentro do wasm.
EMSCRIPTEN_KEEPALIVE
void liberarMemoria(char *ptr) {
    free(ptr);
}

// TESTE LOCAL (só compila fora do Emscripten, não afeta o wasm)
// Compilar nativo: gcc calculadora_cr_v2.c -o teste -lm
// Compilar wasm:   emcc calculadora_cr_v2.c -o calculadora_cr.js -s EXPORTED_RUNTIME_METHODS='["ccall","allocateUTF8"]' -s EXPORTED_FUNCTIONS='["_calcularTudo","_liberarMemoria","_free"]' -O2
#ifndef __EMSCRIPTEN__
int main() {
    const char *csvTeste =
        "Calculo 2,4,8.0,6.0,nan,1,nan\n"        // parcial 7,00 -> FINAL, sem arredondar
        "Fisica 1,3,5.0,5.5,7.5,1,nan\n"         // 6,375 -> 6,38 -> 6,4
        "Programacao,4,8.8,8.9,nan,1,nan\n"      // 8,85 empate sem escolha -> 8,85
        "Estatistica,3,8.8,8.9,nan,1,8.8\n"      // 8,85 com escolha do usuario -> 8,8
        "Algebra Linear,3,6.0,5.0,6.0,2,nan\n"   // 5,75 -> empate -> 5,75
        "Quimica,2,4.0,nan,nan,2,nan\n"          // PARCIAL 4,0
        "Direito,2,3.84,4.0,6.0,2,nan\n"         // final 4,96 -> 5,0 (vira APROVADO)
        "Etica,2,3.9,3.9,6.0,2,nan\n"            // final 4,95 -> empate -> fica 4,95 (REPROVADO ate escolher)
        "Logica,2,3.9,3.9,6.0,2,5.0\n"           // mesmo 4,95, mas usuario escolheu 5,0 -> APROVADO
        "Redacao,2,nan,nan,nan,3,nan\n";         // SEM_NOTAS

    char *resultado = calcularTudo(csvTeste);
    printf("%s", resultado);
    liberarMemoria(resultado);

    return 0;
}
#endif