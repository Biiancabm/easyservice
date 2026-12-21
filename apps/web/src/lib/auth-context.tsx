import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api, lerToken, limparToken, salvarToken } from './api';
import type { Conta } from '../types';

interface RegisterInput {
  nome: string;
  email: string;
  senha: string;
  telefone?: string;
}

interface LoginInput {
  email: string;
  senha: string;
  lembrar?: boolean;
}

type DadosPerfil = Partial<Pick<Conta, 'nome' | 'telefone' | 'endereco' | 'instrucoesAcesso'>>;

interface AuthContextValue {
  user: Conta | null;
  carregando: boolean;
  login: (input: LoginInput) => Promise<void>;
  registrar: (input: RegisterInput) => Promise<void>;
  // Campo enviado vazio ('') é apagado
  atualizarPerfil: (dados: DadosPerfil) => Promise<void>;
  sair: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Conta | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    const token = lerToken();
    if (!token) {
      setCarregando(false);
      return;
    }
    api
      .get<Conta>('/auth/me')
      .then((res) => setUser(res.data))
      .catch(() => limparToken())
      .finally(() => setCarregando(false));
  }, []);

  async function login({ lembrar = true, ...input }: LoginInput) {
    const res = await api.post('/auth/login', input);
    salvarToken(res.data.accessToken, lembrar);
    setUser(res.data.user);
  }

  async function registrar(input: RegisterInput) {
    const res = await api.post('/auth/registro', input);
    salvarToken(res.data.accessToken);
    setUser(res.data.user);
  }

  async function atualizarPerfil(dados: DadosPerfil) {
    const res = await api.patch<Conta>('/auth/me', dados);
    setUser(res.data);
  }

  function sair() {
    limparToken();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, carregando, login, registrar, atualizarPerfil, sair }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return ctx;
}
