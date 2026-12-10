import axios from 'axios';
import { supabase } from '../lib/supabase';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Injeta JWT automaticamente em todas as requisições autenticadas.
// Usa a sessão atual do Supabase, que se renova sozinha (o token dura ~1h); sem isso, quem deixa
// o painel aberto por horas (ex.: monitoramento) cairia no login quando o token antigo vencesse.
api.interceptors.request.use(async (config) => {
  let token = localStorage.getItem('token');
  try {
    const { data } = await supabase.auth.getSession();
    const atual = data.session?.access_token;
    if (atual) {
      if (atual !== token) localStorage.setItem('token', atual);
      token = atual;
    }
  } catch {
    // sem sessão do Supabase: segue com o token salvo
  }
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Desloga automaticamente se a API retornar 401
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;
