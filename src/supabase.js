// Acesso ao banco. Nada aqui sabe da existencia do wasm -- e so CRUD puro.

import { createClient } from '@supabase/supabase-js';
import { PESO_PADRAO, paraNumero } from './formato.js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TABELA = 'materias';
const COLUNAS = 'id, nome, peso, p1, p2, pf, periodo, media_ajustada';

// Colunas numeric podem voltar como string, dependendo da versao do PostgREST.
// Normalizar na fronteira evita comparacao de float com string espalhada pelo
// resto do codigo -- a deteccao de empate compara media_ajustada com numero.
const NUMERICAS = ['peso', 'p1', 'p2', 'pf', 'periodo', 'media_ajustada'];

function normalizar(linha) {
  if (!linha) return linha;

  const saida = { ...linha };
  for (const campo of NUMERICAS) {
    const n = paraNumero(saida[campo]);
    saida[campo] = n === null || Number.isNaN(n) ? null : n;
  }
  return saida;
}

// Pega o id do usuario logado. Lanca erro se ninguem estiver logado --
// nenhuma operacao de materia deveria rodar sem usuario autenticado.
async function idUsuarioLogado() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Usuario nao autenticado.');
  return data.user.id;
}

// Busca as materias do usuario logado.
// A RLS ja garante isolamento por usuario, mas filtrar explicitamente
// deixa a intencao clara e evita depender so da policy em caso de bug.
export async function listarMaterias() {
  const userId = await idUsuarioLogado();

  const { data, error } = await supabase
    .from(TABELA)
    .select(COLUNAS)
    .eq('user_id', userId)
    .order('periodo', { ascending: true })
    .order('nome', { ascending: true });

  if (error) throw new Error(`Erro ao listar materias: ${error.message}`);
  return (data ?? []).map(normalizar);
}

export async function criarMateria(materia) {
  const userId = await idUsuarioLogado();

  // peso vazio no formulario vira o padrao aqui: o banco tem a coluna como
  // inteiro e o C precisa de um peso pra ponderar o CR.
  const peso = paraNumero(materia.peso);

  const { data, error } = await supabase
    .from(TABELA)
    .insert({
      user_id: userId,
      nome: materia.nome,
      peso: peso === null || Number.isNaN(peso) ? PESO_PADRAO : Math.trunc(peso),
      p1: materia.p1 ?? null,
      p2: materia.p2 ?? null,
      pf: materia.pf ?? null,
      periodo: materia.periodo,
      media_ajustada: materia.media_ajustada ?? null,
    })
    .select(COLUNAS)
    .single();

  if (error) throw new Error(`Erro ao criar materia: ${error.message}`);
  return normalizar(data);
}

// Atualiza so os campos passados em `campos` (ex: { p2: 7.5 }).
// nome e periodo nao entram aqui de proposito: os dois sao imutaveis apos a
// criacao, porque a chave unique (user_id, nome, periodo) e o que liga a linha
// calculada de volta ao registro do banco.
const CAMPOS_EDITAVEIS = new Set(['peso', 'p1', 'p2', 'pf', 'media_ajustada']);

export async function atualizarMateria(id, campos) {
  const userId = await idUsuarioLogado();

  const permitidos = Object.fromEntries(
    Object.entries(campos).filter(([campo]) => CAMPOS_EDITAVEIS.has(campo))
  );

  if (Object.keys(permitidos).length === 0) {
    throw new Error('Nenhum campo editavel informado.');
  }

  const { data, error } = await supabase
    .from(TABELA)
    .update(permitidos)
    .eq('id', id)
    .eq('user_id', userId) // defesa extra, alem da RLS
    .select(COLUNAS)
    .single();

  if (error) throw new Error(`Erro ao atualizar materia: ${error.message}`);
  return normalizar(data);
}

export async function deletarMateria(id) {
  const userId = await idUsuarioLogado();

  const { error } = await supabase
    .from(TABELA)
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) throw new Error(`Erro ao deletar materia: ${error.message}`);
}
