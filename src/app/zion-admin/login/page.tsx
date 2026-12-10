"use client";

import { useState } from "react";
import ZionMark from "@/components/ZionMark";
import "../admin-mobile-foundation.css";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { ArrowIcon, EyeIcon, LockIcon, MailIcon, SacredCircuitFrame, ShieldLockIcon } from "@/components/auth/SacredCircuitFrame";

export default function ZionAdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        throw new Error("Email ou senha inválidos.");
      }

      const authenticatedUser = data.user;

      if (!authenticatedUser?.id) {
        await supabase.auth.signOut();
        throw new Error("NÃ£o foi possÃ­vel validar o usuÃ¡rio autenticado.");
      }

      const { data: admin, error: adminError } = await supabase
        .from("zion_internal_admins")
        .select("id, role, is_active")
        .eq("user_id", authenticatedUser.id)
        .eq("is_active", true)
        .maybeSingle();

      if (adminError || !admin) {
        await supabase.auth.signOut();
        throw new Error("Este usuário não tem acesso ao painel interno do ZION.");
      }

      router.push("/zion-admin");
      router.refresh();
    } catch (e: any) {
      setErr(e?.message ?? "Falha ao entrar no painel interno.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="zion-sacred-page zion-sacred-page--admin zion-topographic relative isolate flex min-h-dvh w-full flex-col overflow-x-hidden">
      <div className="zion-topographic-terrain" aria-hidden="true" />
      <div className="zion-sacred-stage zion-topographic-stage relative z-10 flex w-full min-w-0 flex-1 items-center justify-center">
        <header className="zion-topographic-brand">
          <div className="zion-adm-mobile-login-mark"><ZionMark /></div>
          <div className="zion-topographic-wordmark">ZION <span>ADM</span></div>
          <p>Painel administrativo</p>
          <div className="zion-topographic-brand-line" aria-hidden="true" />
        </header>
        <SacredCircuitFrame variant="admin">
          <div className="zion-sacred-shield"><ShieldLockIcon /></div>
          <div className="zion-topographic-intro">
            <h1 className="zion-sacred-title">Acesso administrativo</h1>
            <p>Área restrita de gestão e controle do ZION.</p>
          </div>

        {err && (
          <div className="zion-topographic-error">
            {err}
          </div>
        )}

        <form onSubmit={onSubmit} className="zion-sacred-form">
          <div>
            <label className="text-xs font-medium text-slate-200">E-mail</label>
            <div className="relative mt-1.5"><span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-200"><MailIcon /></span><input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-w-0 border border-slate-300/40 bg-[#0b2530]/90 px-10 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
              placeholder="Seu e-mail"
              autoComplete="email"
              type="email"
            /></div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-200">Senha</label>
            <div className="relative mt-1.5"><span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-200"><LockIcon /></span><input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
              className="w-full min-w-0 border border-slate-300/40 bg-[#0b2530]/90 px-10 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
              placeholder="Sua senha"
              autoComplete="current-password"
            />
              <button
                type="button"
                onClick={() => setShowPassword((current) => !current)}
                className="absolute inset-y-0 right-3 flex items-center justify-center rounded-lg px-2 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                title={showPassword ? "Ocultar senha" : "Mostrar senha"}
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>
          </div>

          <button
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-[#00151e] transition hover:bg-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Entrando..." : <> <ShieldLockIcon className="h-4 w-4" /> Entrar no painel interno <ArrowIcon /></>}
          </button>
        </form>
        </SacredCircuitFrame>
      </div>
      <footer className="zion-sacred-footer relative z-10">
        <div className="zion-sacred-footer-links">
          <a href="/privacy-policy">Política de Privacidade</a>
          <span aria-hidden="true">|</span>
          <a href="/terms-of-service">Termos de Serviço</a>
          <span aria-hidden="true">|</span>
          <a href="/data-deletion">Exclusão de Dados</a>
        </div>
      </footer>
    </main>
  );
}
