/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
import {
  Bell,
  BellOff,
  Smartphone,
  Send,
  CheckCircle2,
  Share,
  Copy,
  Check,
  MessageSquare,
  Save,
  ExternalLink,
} from "lucide-react";
import { auth, onAuthStateChanged } from "../lib/firebase";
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

  // Unified Admin Alerts state (Telegram Free | TextMeBot | CallMeBot | Evolution | Z-API)
  const [showWaPanel, setShowWaPanel] = useState<boolean>(false);
  const [waEnabled, setWaEnabled] = useState<boolean>(false);
  const [waProvider, setWaProvider] = useState<"telegram" | "textmebot" | "callmebot" | "evolution" | "zapi">("telegram");
  const [waAdminPhone, setWaAdminPhone] = useState<string>("5511960623320");
  const [waTelegramToken, setWaTelegramToken] = useState<string>("");
  const [waHasTelegramToken, setWaHasTelegramToken] = useState<boolean>(false);
  const [waTelegramChatId, setWaTelegramChatId] = useState<string>("");
  const [waTextmebotKey, setWaTextmebotKey] = useState<string>("");
  const [waHasTextmebotKey, setWaHasTextmebotKey] = useState<boolean>(false);
  const [waCallmebotKey, setWaCallmebotKey] = useState<string>("");
  const [waHasCallmebotKey, setWaHasCallmebotKey] = useState<boolean>(false);
  const [waEvolutionUrl, setWaEvolutionUrl] = useState<string>("");
  const [waEvolutionInstance, setWaEvolutionInstance] = useState<string>("");
  const [waEvolutionKey, setWaEvolutionKey] = useState<string>("");
  const [waHasEvolutionKey, setWaHasEvolutionKey] = useState<boolean>(false);
  const [waZapiInstanceId, setWaZapiInstanceId] = useState<string>("");
  const [waZapiToken, setWaZapiToken] = useState<string>("");
  const [waZapiClientToken, setWaZapiClientToken] = useState<string>("");
  const [waHasZapiToken, setWaHasZapiToken] = useState<boolean>(false);
  const [waBusy, setWaBusy] = useState<boolean>(false);
  const [waStatusMsg, setWaStatusMsg] = useState<string>("");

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
    } else {
      setPermission(Notification.permission);
    }

    let active = true;
    (async () => {
      if (pushSupported) {
        try {
          const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
          const readyReg = await navigator.serviceWorker.ready;
          const resolvedReg = readyReg || reg;
          if (active) {
            setSwReg(resolvedReg);
            const existingSub = await resolvedReg.pushManager.getSubscription();
            if (active) setSubscription(existingSub);
          }
        } catch (err) {
          console.warn("[PUSH] SW init deferred:", err);
        }
      }

      // 1. Pre-fetch VAPID public key immediately (no auth needed — keeps iOS Safari tap gesture instant)
      try {
        const res = await fetch("/api/push/vapid-public-key");
        if (res.ok) {
          const data = await res.json();
          if (active && data.publicKey) setVapidPublicKey(data.publicKey);
        }
      } catch {}
    })();

    // 2. Load WhatsApp alert config once Firebase Auth user is hydrated
    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      if (!u || !active) return;
      try {
        const idToken = await u.getIdToken(true).catch(() => undefined);
        const waRes = await fetch("/api/admin/whatsapp-alerts/config", {
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
        });
        if (waRes.ok && active) {
          const d = await waRes.json();
          setWaEnabled(Boolean(d.enabled));
          if (["telegram", "textmebot", "callmebot", "evolution", "zapi"].includes(d.provider)) {
            setWaProvider(d.provider);
          }
          if (d.adminPhone) setWaAdminPhone(d.adminPhone);
          setWaHasTelegramToken(Boolean(d.hasTelegramToken));
          setWaTelegramChatId(d.telegramChatId || "");
          setWaHasTextmebotKey(Boolean(d.hasTextmebotKey));
          setWaHasCallmebotKey(Boolean(d.hasCallmebotKey));
          setWaEvolutionUrl(d.evolutionUrl || "");
          setWaEvolutionInstance(d.evolutionInstance || "");
          setWaHasEvolutionKey(Boolean(d.hasEvolutionKey));
          setWaZapiInstanceId(d.zapiInstanceId || "");
          setWaHasZapiToken(Boolean(d.hasZapiToken));
        }
      } catch {}
    });

    return () => {
      active = false;
      unsubAuth();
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
      const rawMsg = String(err?.message || "");
      if (rawMsg.toLowerCase().includes("push service not available")) {
        setStatusMsg(
          "Este navegador embutido não tem serviço de Push. Abra /admin no Safari do iPhone (Tela de Início em HTTPS) ou no Chrome/Safari real do Mac para ativar Push."
        );
      } else {
        setStatusMsg("Não foi possível ativar Push: " + (rawMsg || "verifique se está em HTTPS/Tela de Início"));
      }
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
        setStatusMsg("Nenhum aparelho inscrito ainda. Clique em 'Ativar Push Aqui' primeiro.");
      }
    } catch {
      setStatusMsg("Erro ao disparar Push de teste.");
    } finally {
      setBusy(false);
    }
  };

  const handleDetectTelegramChatId = async () => {
    setWaBusy(true);
    setWaStatusMsg("");
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/admin/whatsapp-alerts/telegram-detect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ telegramBotToken: waTelegramToken }),
      });
      const data = await res.json();
      if (res.ok && data.chatId) {
        setWaTelegramChatId(data.chatId);
        setWaEnabled(true);
        setWaStatusMsg(`✅ Chat ID detectado (${data.chatId} · ${data.username})! Agora clique em Salvar Configuração.`);
      } else {
        setWaStatusMsg(`⚠️ ${data.error || "Não foi possível detectar o Chat ID."}`);
      }
    } catch (err: any) {
      setWaStatusMsg("⚠️ Erro ao detectar Chat ID: " + err?.message);
    } finally {
      setWaBusy(false);
    }
  };

  const handleSaveWhatsAppConfig = async () => {
    setWaBusy(true);
    setWaStatusMsg("");
    const hasNewKey = Boolean(
      waTelegramToken.trim() ||
        waTextmebotKey.trim() ||
        waCallmebotKey.trim() ||
        waEvolutionKey.trim() ||
        waZapiToken.trim()
    );
    const nextEnabled = hasNewKey ? true : waEnabled;
    if (hasNewKey && !waEnabled) setWaEnabled(true);

    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/admin/whatsapp-alerts/config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          enabled: nextEnabled,
          provider: waProvider,
          adminPhone: waAdminPhone,
          telegramBotToken: waTelegramToken,
          telegramChatId: waTelegramChatId,
          textmebotApiKey: waTextmebotKey,
          callmebotApiKey: waCallmebotKey,
          evolutionUrl: waEvolutionUrl,
          evolutionInstance: waEvolutionInstance,
          evolutionApiKey: waEvolutionKey,
          zapiInstanceId: waZapiInstanceId,
          zapiToken: waZapiToken,
          zapiClientToken: waZapiClientToken,
        }),
      });
      if (res.ok) {
        if (waTelegramToken.trim()) setWaHasTelegramToken(true);
        if (waTextmebotKey.trim()) setWaHasTextmebotKey(true);
        if (waCallmebotKey.trim()) setWaHasCallmebotKey(true);
        if (waEvolutionKey.trim()) setWaHasEvolutionKey(true);
        if (waZapiToken.trim()) setWaHasZapiToken(true);
        setWaTelegramToken("");
        setWaTextmebotKey("");
        setWaCallmebotKey("");
        setWaEvolutionKey("");
        setWaZapiToken("");
        setWaZapiClientToken("");
        setWaStatusMsg("✅ Configuração de alertas salva! Clique em 'Testar Alerta' para validar.");
      } else {
        const d = await res.json().catch(() => ({}));
        setWaStatusMsg("⚠️ Erro ao salvar: " + (d.error || res.statusText));
      }
    } catch (err: any) {
      setWaStatusMsg("⚠️ Erro de conexão: " + err?.message);
    } finally {
      setWaBusy(false);
    }
  };

  const handleTestWhatsApp = async () => {
    setWaBusy(true);
    setWaStatusMsg("");
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/admin/whatsapp-alerts/test", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
      });
      const data = await res.json();
      if (data.sent) {
        setWaStatusMsg(`✅ Mensagem de teste enviada para seu WhatsApp via ${String(data.provider || waProvider).toUpperCase()}!`);
      } else {
        setWaStatusMsg(`⚠️ Não enviado: ${data.error || "verifique se ativou e salvou sua chave."}`);
      }
    } catch (err: any) {
      setWaStatusMsg("⚠️ Falha ao testar WhatsApp: " + err?.message);
    } finally {
      setWaBusy(false);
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
  const waConfigured =
    waEnabled &&
    ((waProvider === "telegram" && waHasTelegramToken && Boolean(waTelegramChatId)) ||
      (waProvider === "textmebot" && waHasTextmebotKey) ||
      (waProvider === "callmebot" && waHasCallmebotKey) ||
      (waProvider === "evolution" && waHasEvolutionKey && Boolean(waEvolutionUrl)) ||
      (waProvider === "zapi" && waHasZapiToken && Boolean(waZapiInstanceId)));

  return (
    <div className="bg-stone-900/90 border border-white/10 rounded-xl p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
              subscription || waConfigured
                ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-400"
                : "bg-brand-red/15 border-brand-red/35 text-brand-red"
            }`}
          >
            {subscription || waConfigured ? (
              <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Smartphone size={18} strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-white">
                Alertas em Tempo Real (Push iPhone + WhatsApp)
              </span>
              {subscription ? (
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Push Ativo
                </span>
              ) : (
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/5 text-zinc-400 border border-white/10">
                  {needsIosInstall ? "Instale no iPhone" : "Push Off"}
                </span>
              )}
              {waConfigured && (
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  WhatsApp Ativo
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 leading-snug">
              Alertas instantâneos: <strong>Novas Reservas / Sinal Pago</strong>,{" "}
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
              className="bg-brand-red hover:bg-red-600 text-white text-xs font-semibold px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Bell size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>{busy ? "Ativando..." : "Ativar Push"}</span>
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
                className="bg-stone-800 hover:bg-stone-700 text-zinc-300 border border-white/10 text-xs px-2.5 py-2 rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <BellOff size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Off</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowWaPanel((prev) => !prev)}
            className={`text-xs font-semibold px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
              showWaPanel || waConfigured
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25"
                : "bg-stone-800 hover:bg-stone-700 text-zinc-200 border-white/10"
            }`}
          >
            <MessageSquare size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Alertas WhatsApp</span>
          </button>

          <button
            type="button"
            onClick={() => setShowIosGuide((prev) => !prev)}
            className="bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10 text-xs font-medium px-3 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Share size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>App iPhone</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="text-xs font-mono text-emerald-300 bg-stone-950 border border-white/10 rounded-lg px-3 py-2">
          {statusMsg}
        </div>
      )}

      {/* Unified WhatsApp Alerts Config Drawer (CallMeBot Free | Evolution API | Z-API) */}
      {showWaPanel && (
        <div className="bg-stone-950 border border-emerald-500/30 rounded-xl p-4 space-y-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
            <span className="font-mono text-[11px] uppercase font-bold text-emerald-400">
              💬 Bot de Alertas no WhatsApp do Administrador
            </span>
            <button
              type="button"
              onClick={() => setWaEnabled((prev) => !prev)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                waEnabled
                  ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                  : "bg-stone-900 border-white/15 text-zinc-400 hover:text-white"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${waEnabled ? "bg-emerald-400" : "bg-zinc-500"}`} />
              <span>{waEnabled ? "Envios Automáticos: ATIVADO" : "Envios Automáticos: DESATIVADO (Clique para ativar)"}</span>
            </button>
          </div>

          {/* Provider Switcher */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {(
              [
                { id: "telegram", label: "Telegram (Grátis ★)" },
                { id: "textmebot", label: "TextMeBot (Whats)" },
                { id: "callmebot", label: "CallMeBot" },
                { id: "evolution", label: "Evolution API" },
                { id: "zapi", label: "Z-API" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWaProvider(opt.id)}
                className={`py-2 px-2 rounded-lg border font-mono text-[10px] font-bold transition-colors cursor-pointer ${
                  waProvider === opt.id
                    ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-300"
                    : "bg-stone-900 border-white/10 text-zinc-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Admin Phone (WhatsApp providers only) */}
          {waProvider !== "telegram" && (
            <div>
              <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                Seu WhatsApp para receber os alertas (DDI + DDD + Número)
              </label>
              <input
                type="tel"
                value={waAdminPhone}
                onChange={(e) => setWaAdminPhone(e.target.value)}
                placeholder="5511960623320"
                className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
              />
            </div>
          )}

          {waProvider === "telegram" && (
            <div className="space-y-2.5">
              <div className="bg-stone-900/90 border border-white/10 rounded-lg p-3 space-y-1.5 text-[11px] text-zinc-300">
                <span className="font-mono text-[10px] uppercase font-bold text-sky-300 block">
                  ⚡ Telegram Bot — 100% Grátis, Oficial, Instantâneo e NUNCA lota:
                </span>
                <p>
                  1. Abra o <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" className="text-sky-400 underline font-bold">@BotFather</a> no Telegram, envie <code className="text-emerald-300">/newbot</code> e copie o <strong>Token</strong>.
                </p>
                <p>
                  2. Abra o seu novo bot no Telegram e clique em <strong>Iniciar (/start)</strong>.
                </p>
                <p>
                  3. Cole o Token abaixo e clique em <strong>Detectar meu Chat ID</strong>!
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                    Telegram Bot Token {waHasTelegramToken ? "(✓ salvo)" : ""}
                  </label>
                  <input
                    type="password"
                    value={waTelegramToken}
                    onChange={(e) => setWaTelegramToken(e.target.value)}
                    placeholder={waHasTelegramToken ? "•••••••• (salvo)" : "Ex: 7123456:AAH..."}
                    className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                    Seu Chat ID
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={waTelegramChatId}
                      onChange={(e) => setWaTelegramChatId(e.target.value)}
                      placeholder="Ex: 123456789"
                      className="flex-1 bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                    />
                    <button
                      type="button"
                      disabled={waBusy}
                      onClick={handleDetectTelegramChatId}
                      className="bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-mono font-bold px-2.5 py-2 rounded-lg shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Detectar ID
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {waProvider === "textmebot" && (
            <div className="space-y-2.5">
              <div className="bg-stone-900/90 border border-white/10 rounded-lg p-3 space-y-1.5 text-[11px] text-zinc-300">
                <span className="font-mono text-[10px] uppercase font-bold text-amber-300 block">
                  💬 TextMeBot (WhatsApp alternativo ao CallMeBot):
                </span>
                <p>
                  Solicite sua APIKEY no site oficial e vincule seu WhatsApp pelo link recebido no e-mail:
                </p>
                <a
                  href="https://www.textmebot.com/#lepopup-NewApiKey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 mt-1 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/35 px-3 py-1.5 rounded-md font-mono text-[10px] font-bold transition-colors"
                >
                  <ExternalLink size={12} />
                  <span>Solicitar APIKEY no TextMeBot</span>
                </a>
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                  TextMeBot APIKEY {waHasTextmebotKey ? "(✓ já salva)" : ""}
                </label>
                <input
                  type="password"
                  value={waTextmebotKey}
                  onChange={(e) => setWaTextmebotKey(e.target.value)}
                  placeholder={waHasTextmebotKey ? "••••••••" : "Cole sua TextMeBot APIKEY"}
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          )}

          {/* Provider-specific fields */}
          {waProvider === "callmebot" && (
            <div className="space-y-2.5">
              <div className="bg-stone-900/90 border border-white/10 rounded-lg p-3 space-y-1.5 text-[11px] text-zinc-300">
                <span className="font-mono text-[10px] uppercase font-bold text-amber-300 block">
                  ⚡ Como ativar o CallMeBot grátis em 2 minutos:
                </span>
                <p>
                  1. Toque no botão abaixo e envie a mensagem pronta <code className="text-emerald-300">I allow callmebot to send me messages</code> no WhatsApp.
                </p>
                <p>
                  2. O bot responderá em segundos com sua <strong>APIKEY</strong>. Cole abaixo, marque <em>Ativar</em> e salve!
                </p>
                <a
                  href="https://wa.me/34663636929?text=I%20allow%20callmebot%20to%20send%20me%20messages"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 mt-1 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/35 px-3 py-1.5 rounded-md font-mono text-[10px] font-bold transition-colors"
                >
                  <ExternalLink size={12} />
                  <span>Abrir WhatsApp (+34 663 63 69 29) e Pegar Minha APIKEY Grátis</span>
                </a>
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                  CallMeBot APIKEY {waHasCallmebotKey ? "(✓ já salva — deixe vazio para manter)" : ""}
                </label>
                <input
                  type="password"
                  value={waCallmebotKey}
                  onChange={(e) => setWaCallmebotKey(e.target.value)}
                  placeholder={waHasCallmebotKey ? "•••••••• (chave salva)" : "Ex: 1234567"}
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          )}

          {waProvider === "evolution" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">URL da Evolution API</label>
                <input
                  type="url"
                  value={waEvolutionUrl}
                  onChange={(e) => setWaEvolutionUrl(e.target.value)}
                  placeholder="https://api.seudominio.com"
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Nome da Instância</label>
                <input
                  type="text"
                  value={waEvolutionInstance}
                  onChange={(e) => setWaEvolutionInstance(e.target.value)}
                  placeholder="triangulo-estudio"
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                  API Key {waHasEvolutionKey ? "(✓ salva)" : ""}
                </label>
                <input
                  type="password"
                  value={waEvolutionKey}
                  onChange={(e) => setWaEvolutionKey(e.target.value)}
                  placeholder={waHasEvolutionKey ? "••••••••" : "Sua Evolution API Key"}
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          )}

          {waProvider === "zapi" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Instance ID</label>
                <input
                  type="text"
                  value={waZapiInstanceId}
                  onChange={(e) => setWaZapiInstanceId(e.target.value)}
                  placeholder="3C9F..."
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                  Token {waHasZapiToken ? "(✓ salvo)" : ""}
                </label>
                <input
                  type="password"
                  value={waZapiToken}
                  onChange={(e) => setWaZapiToken(e.target.value)}
                  placeholder={waHasZapiToken ? "••••••••" : "Token Z-API"}
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Client-Token (opcional)</label>
                <input
                  type="password"
                  value={waZapiClientToken}
                  onChange={(e) => setWaZapiClientToken(e.target.value)}
                  placeholder="Account Security Token"
                  className="w-full bg-stone-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={waBusy}
              onClick={handleSaveWhatsAppConfig}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>{waBusy ? "Salvando..." : "Salvar Configuração"}</span>
            </button>
            <button
              type="button"
              disabled={waBusy}
              onClick={handleTestWhatsApp}
              className="bg-stone-800 hover:bg-stone-700 text-emerald-300 border border-emerald-500/35 text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>Testar Alerta no WhatsApp</span>
            </button>
          </div>

          {waStatusMsg && (
            <div className="text-[11px] font-mono text-zinc-200 bg-stone-900 border border-white/10 rounded-lg px-3 py-2">
              {waStatusMsg}
            </div>
          )}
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
              faça login e toque em <strong className="text-brand-red">&ldquo;Ativar Push&rdquo;</strong>.
            </li>
          </ol>
        </div>
      )}
    </div>
  );
}
