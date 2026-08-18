// Acesso ao banco. Nada aqui sabe da existencia do wasm -- e so CRUD puro.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TABELA = 'materias';
const COLUNAS = 'id, nome, peso, p1, p2, pf, periodo';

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
  return data ?? [];
}

export async function criarMateria(materia) {
  const userId = await idUsuarioLogado();

  const { data, error } = await supabase
    .from(TABELA)
    .insert({
      user_id: userId,
      nome: materia.nome,
      peso: materia.peso,
      p1: materia.p1 ?? null,
      p2: materia.p2 ?? null,
      pf: materia.pf ?? null,
      periodo: materia.periodo,
    })
    .select(COLUNAS)
    .single();

  if (error) throw new Error(`Erro ao criar materia: ${error.message}`);
  return data;
}

// Atualiza so os campos passados em `campos` (ex: { p2: 7.5 }).
export async function atualizarMateria(id, campos) {
  const userId = await idUsuarioLogado();

  const { data, error } = await supabase
    .from(TABELA)
    .update(campos)
    .eq('id', id)
    .eq('user_id', userId) // defesa extra, alem da RLS
    .select(COLUNAS)
    .single();

  if (error) throw new Error(`Erro ao atualizar materia: ${error.message}`);
  return data;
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