/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
import { Bell, BellOff, Smartphone, Send, CheckCircle2, Share, Copy, Check } from "lucide-react";
import { auth } from "../lib/firebase";
import {
  isIOSDevice,
  isStandalonePwa,
  urlBase64ToUint8Array,
  clearAppBadge,
} from "../lib/pwa";

export default function AdminPushBanner() {
  const [swReg, setSwReg] = useState<ServiceWorkerRegistration | null>(null);
  const [vapidPublicKey, setVapidPublicKey] = useState<string>("");
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [showIosGuide, setShowIosGuide] = useState<boolean>(false);

  const isIOS = isIOSDevice();
  const isStandalone = isStandalonePwa();
  const pushSupported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  // CRITICAL iOS Safari rule: pre-load SW registration + VAPID public key BEFORE user clicks
  useEffect(() => {
    clearAppBadge();

    if (!pushSupported) {
      setPermission("unsupported");
      return;
    }

    setPermission(Notification.permission);

    let active = true;
    (async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        const readyReg = await navigator.serviceWorker.ready;
        const resolvedReg = readyReg || reg;
        if (!active) return;
        setSwReg(resolvedReg);

        const existingSub = await resolvedReg.pushManager.getSubscription();
        if (active) setSubscription(existingSub);
      } catch (err) {
        console.warn("[PUSH] SW init deferred:", err);
      }

      try {
        const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
        const res = await fetch("/api/push/vapid-public-key", {
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
        });
        if (res.ok) {
          const data = await res.json();
          if (active && data.publicKey) {
            setVapidPublicKey(data.publicKey);
          }
        }
      } catch (err) {
        console.warn("[PUSH] Could not pre-fetch VAPID key:", err);
      }
    })();

    return () => {
      active = false;
    };
  }, [pushSupported]);

  // Synchronous gesture entry -> requestPermission -> pushManager.subscribe (iOS 16.4+ WebKit safe)
  const handleEnablePush = async () => {
    if (!pushSupported || !swReg) {
      setStatusMsg("Abra o app instalado na Tela de Início do iPhone para ativar Push.");
      return;
    }
    if (!vapidPublicKey) {
      setStatusMsg("Servidor Push indisponível no modo offline. Tente no servidor principal.");
      return;
    }

    setBusy(true);
    setStatusMsg("");
    try {
      let perm = Notification.permission;
      if (perm === "default") {
        perm = await Notification.requestPermission();
      }
      setPermission(perm);

      if (perm !== "granted") {
        setStatusMsg("Permissão de notificação negada. Ative em Ajustes → Notificações → Triângulo Admin.");
        return;
      }

      // First PushManager await right inside user gesture handler
      const sub = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });

      setSubscription(sub);

      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const deviceLabel = isIOS
        ? "iPhone (App Admin)"
        : navigator.userAgent.includes("Mac")
        ? "Mac (Navegador)"
        : "Dispositivo Admin";

      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          deviceLabel,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setStatusMsg(`✅ Push ativado! (${data.totalDevices || 1} aparelho(s) admin conectado(s))`);
      } else {
        setStatusMsg("⚠️ Push inscrito localmente, mas o servidor não confirmou.");
      }
    } catch (err: any) {
      console.error("[PUSH] Subscribe error:", err);
      setStatusMsg("Não foi possível ativar Push: " + (err?.message || "verifique se está em HTTPS/Tela de Início"));
    } finally {
      setBusy(false);
    }
  };

  const handleDisablePush = async () => {
    if (!subscription) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      setSubscription(null);
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      await fetch("/api/push/unsubscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
      setStatusMsg("Notificações Push desativadas neste aparelho.");
    } finally {
      setBusy(false);
    }
  };

  const handleTestPush = async () => {
    setBusy(true);
    setStatusMsg("");
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/push/test", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
      });
      const data = await res.json();
      if (data.success) {
        setStatusMsg(`✅ Push de teste enviado para ${data.sent} aparelho(s)!`);
      } else {
        setStatusMsg("Nenhum aparelho inscrito ainda. Clique em 'Ativar Push' primeiro.");
      }
    } catch {
      setStatusMsg("Erro ao disparar Push de teste.");
    } finally {
      setBusy(false);
    }
  };

  const adminAppUrl =
    typeof window !== "undefined" ? `${window.location.origin}/admin` : "https://trianguloestudio.online/admin";

  const handleCopyAdminLink = () => {
    navigator.clipboard?.writeText(adminAppUrl).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const needsIosInstall = isIOS && !isStandalone;

  return (
    <div className="bg-stone-900/90 border border-white/10 rounded-xl p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
              subscription
                ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-400"
                : "bg-brand-red/15 border-brand-red/35 text-brand-red"
            }`}
          >
            {subscription ? (
              <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Smartphone size={18} strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-white">
                App iPhone & Notificações Push em Tempo Real
              </span>
              {subscription ? (
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Push Ativo
                </span>
              ) : (
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/5 text-zinc-400 border border-white/10">
                  {needsIosInstall ? "Instale no iPhone" : "Desativado"}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 leading-snug">
              Alertas instantâneos na tela bloqueada: <strong>Novas Reservas / Sinal Pago</strong>,{" "}
              <strong>Mensagens no Chat</strong> e <strong>Cancelamentos / Lista de Espera</strong>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {!needsIosInstall && pushSupported && !subscription && (
            <button
              type="button"
              disabled={busy}
              onClick={handleEnablePush}
              className="bg-brand-red hover:bg-red-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Bell size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{busy ? "Ativando..." : "Ativar Push Aqui"}</span>
            </button>
          )}

          {subscription && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={handleTestPush}
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Send size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Testar Push</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDisablePush}
                className="bg-stone-800 hover:bg-stone-700 text-zinc-300 border border-white/10 text-xs px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <BellOff size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Desativar</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowIosGuide((prev) => !prev)}
            className="bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10 text-xs font-medium px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Share size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Como instalar no iPhone</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="text-xs font-mono text-emerald-300 bg-stone-950 border border-white/10 rounded-lg px-3 py-2">
          {statusMsg}
        </div>
      )}

      {(needsIosInstall || showIosGuide) && (
        <div className="bg-stone-950 border border-white/10 rounded-lg p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-mono text-[10px] uppercase font-bold text-amber-300">
              📱 Instalar App Admin no iPhone (iOS 16.4+)
            </span>
            <button
              type="button"
              onClick={handleCopyAdminLink}
              className="inline-flex items-center gap-1 text-[10px] font-mono text-sky-300 hover:text-sky-200 bg-sky-500/10 border border-sky-500/25 px-2.5 py-1 rounded cursor-pointer"
            >
              {copiedLink ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedLink ? "Link /admin copiado!" : `Copiar ${adminAppUrl}`}</span>
            </button>
          </div>
          <ol className="list-decimal pl-4 space-y-1 text-zinc-300 text-[11px] leading-relaxed">
            <li>
              Abra <strong className="text-white font-mono">/admin</strong> no navegador{" "}
              <strong className="text-white">Safari</strong> do seu iPhone (em produção HTTPS).
            </li>
            <li>
              Toque no botão <strong className="text-white">Compartilhar (↑)</strong> na barra inferior do Safari e
              escolha <strong className="text-white">&ldquo;Adicionar à Tela de Início&rdquo;</strong>.
            </li>
            <li>
              Feche o Safari, abra o ícone <strong className="text-white">Triângulo Admin</strong> na Tela de Início,
              faça login e toque em <strong className="text-brand-red">&ldquo;Ativar Push Aqui&rdquo;</strong>.
            </li>
          </ol>
        </div>
      )}
    </div>
  );
}
