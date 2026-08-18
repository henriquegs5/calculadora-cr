#ifndef __EMSCRIPTEN__
int main() {
    const char *csvTeste =
        "Calculo 2,4,8.0,6.0,nan,1\n"
        "Fisica 1,3,5.0,5.5,7.5,1\n"
        "Programacao,4,9.0,9.5,nan,1\n"
        "Algebra Linear,3,6.0,5.0,6.0,2\n"
        "Quimica,2,4.0,nan,nan,2\n"
        "Redacao,2,nan,nan,nan,3\n";

    char *resultado = calcularTudo(csvTeste);
    printf("%s", resultado);
    liberarMemoria(resultado);

    return 0;
}
#endif