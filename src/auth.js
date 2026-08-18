// Autenticacao de usuario. Multi-user: cada pessoa loga com email/senha
// e so ve/edita as proprias materias (garantido pelas RLS policies do schema.sql).

import { supabase } from './supabase.js';

export async function cadastrar(email, senha) {
  const { data, error } = await supabase.auth.signUp({ email, password: senha });
  if (error) throw new Error(`Erro ao cadastrar: ${error.message}`);
  return data.user;
}

export async function entrar(email, senha) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha });
  if (error) throw new Error(`Erro ao entrar: ${error.message}`);
  return data.user;
}

export async function sair() {
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(`Erro ao sair: ${error.message}`);
}

// Usuario atual, ou null se nao estiver logado.
export async function usuarioAtual() {
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

// Chama o callback sempre que o estado de login mudar (logou, deslogou, token expirou).
// Devolve uma funcao pra cancelar a inscricao.
export function aoMudarAuth(callback) {
  const { data } = supabase.auth.onAuthStateChange((_evento, session) => {
    callback(session?.user ?? null);
  });
  return () => data.subscription.unsubscribe();
}