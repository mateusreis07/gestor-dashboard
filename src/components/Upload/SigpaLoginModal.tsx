import React, { useEffect, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import type { SigpaCredentials } from '../../services/glpiAgent';

interface Props {
  error?: string;
  onClose: () => void;
  onSubmit: (credentials: SigpaCredentials) => void;
}

// Pede o usuário e a senha do SIGPA de quem está usando (cada pessoa usa o próprio acesso).
// A senha fica só neste navegador e é enviada apenas ao agente local.
export const SigpaLoginModal: React.FC<Props> = ({ error, onClose, onSubmit }) => {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (user.trim() && password) onSubmit({ user: user.trim(), password });
  };

  const input: React.CSSProperties = {
    width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1',
    fontSize: '0.95rem', outline: 'none', boxSizing: 'border-box'
  };

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="sigpa-login-title"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 1000 }}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        style={{ background: 'white', borderRadius: '20px', width: '100%', maxWidth: '420px', padding: '24px 28px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '16px' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: '#f0f9ff', color: '#0ea5e9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <KeyRound size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <h2 id="sigpa-login-title" style={{ fontSize: '1.15rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>Acesso ao SIGPA</h2>
            <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '4px 0 0', lineHeight: 1.5 }}>
              Informe seu usuário e senha do banco do SIGPA. Eles ficam salvos só neste navegador.
            </p>
          </div>
          <button type="button" onClick={onClose} title="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px' }}>
            <X size={20} />
          </button>
        </div>

        {error && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: '10px', padding: '10px 12px', fontSize: '0.85rem', marginBottom: '14px' }}>
            {error}
          </div>
        )}

        <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>Usuário</label>
        <input style={{ ...input, marginBottom: '14px' }} value={user} onChange={e => setUser(e.target.value)} autoFocus autoComplete="username" />
        <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>Senha</label>
        <input style={input} type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
          <button type="button" onClick={onClose} style={{ background: '#f1f5f9', border: 'none', color: '#334155', padding: '10px 18px', borderRadius: '10px', fontWeight: 600, cursor: 'pointer' }}>
            Cancelar
          </button>
          <button type="submit" disabled={!user.trim() || !password} style={{ background: '#0ea5e9', border: 'none', color: 'white', padding: '10px 18px', borderRadius: '10px', fontWeight: 700, cursor: 'pointer', opacity: !user.trim() || !password ? 0.6 : 1 }}>
            Buscar dados
          </button>
        </div>
      </form>
    </div>
  );
};
