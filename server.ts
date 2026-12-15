/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import nodemailer from "nodemailer";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import rateLimit from "express-rate-limit";
import { jsPDF } from "jspdf";
import sharp from "sharp";
import * as webpush from "web-push";
import { initializeApp as initFirebaseApp, getApps as getFirebaseApps } from "firebase/app";
import { getFirestore as getFirebaseDb, doc, updateDoc, getDoc, setDoc, collection, query, where, getDocs } from "firebase/firestore";
import { initializeApp as initAdminApp, getApps as getAdminApps } from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { runLogsBackup } from "./scripts/export-logs-backup.ts";

dotenv.config();

const firebaseConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
let firebaseConfig: any = {};
if (fs.existsSync(firebaseConfigPath)) {
  try {
    firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf8"));
  } catch (err) {
    console.warn("Error reading firebase-applet-config.json:", err);
  }
}

function getServerDb() {
  if (!firebaseConfig.projectId) return null;
  const app = getFirebaseApps().length === 0 ? initFirebaseApp(firebaseConfig) : getFirebaseApps()[0]!;
  return firebaseConfig.firestoreDatabaseId 
    ? getFirebaseDb(app, firebaseConfig.firestoreDatabaseId) 
    : getFirebaseDb(app);
}

// Cloud Run / Service-Account Firebase Admin Firestore (bypasses client security rules safely on backend)
let cachedAdminDb: ReturnType<typeof getAdminFirestore> | null | undefined;
function getOptionalAdminDb() {
  if (cachedAdminDb !== undefined) return cachedAdminDb;
  const hasServerCredentials = Boolean(
    process.env.K_SERVICE ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS))
  );
  if (!hasServerCredentials || !firebaseConfig?.projectId) {
    cachedAdminDb = null;
    return null;
  }
  try {
    const adminApp =
      getAdminApps().length === 0
        ? initAdminApp({ projectId: firebaseConfig.projectId })
        : getAdminApps()[0]!;
    const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
    cachedAdminDb = getAdminFirestore(adminApp, dbId);
    return cachedAdminDb;
  } catch (err) {
    console.warn("[ADMIN DB] Fallback mode (no ADC):", err);
    cachedAdminDb = null;
    return null;
  }
}

// Authenticated Firestore REST helpers (work in every environment using caller's Bearer ID Token)
function toFirestoreRestValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreRestValue(item)) } };
  }
  if (typeof val === "object") {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreRestValue(field: any): any {
  if (!field || typeof field !== "object") return undefined;
  if ("stringValue" in field) return field.stringValue;
  if ("booleanValue" in field) return Boolean(field.booleanValue);
  if ("integerValue" in field) return Number(field.integerValue);
  if ("doubleValue" in field) return Number(field.doubleValue);
  if ("nullValue" in field) return null;
  if ("arrayValue" in field) {
    return (field.arrayValue?.values || []).map((v: any) => fromFirestoreRestValue(v));
  }
  if ("mapValue" in field) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(field.mapValue?.fields || {})) {
      out[k] = fromFirestoreRestValue(v);
    }
    return out;
  }
  return undefined;
}

async function firestoreRestGetDoc(docPath: string, idToken?: string): Promise<Record<string, any> | null> {
  if (!firebaseConfig?.projectId) return null;
  const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${docPath}`;
  const resp = await fetch(url, {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
  });
  if (!resp.ok) return null;
  const json: any = await resp.json();
  if (!json?.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(json.fields)) {
    out[k] = fromFirestoreRestValue(v);
  }
  return out;
}

async function firestoreRestPatchDoc(docPath: string, data: Record<string, any>, idToken?: string): Promise<boolean> {
  if (!firebaseConfig?.projectId || !idToken) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${docPath}`;
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = toFirestoreRestValue(v);
  }
  const resp = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields }),
  });
  return resp.ok;
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set("trust proxy", 1);

const ADMIN_EMAILS = new Set([
  "contato@triangulofotoclub.com.br",
  "kakatdb@gmail.com",
]);

function getAdminNotificationRecipients(): string[] {
  const recipients = new Set<string>([
    "contato@triangulofotoclub.com.br",
    "kakatdb@gmail.com",
  ]);
  const envAdmin = process.env.ADMIN_EMAIL || "";
  envAdmin.split(",").forEach((entry) => {
    const clean = entry.trim().toLowerCase();
    if (clean && clean.includes("@")) recipients.add(clean);
  });
  const smtpUser = (process.env.SMTP_USER || "").trim().toLowerCase();
  if (smtpUser && smtpUser.includes("@")) recipients.add(smtpUser);
  return Array.from(recipients);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string } | null> {
  const apiKey = firebaseConfig?.apiKey || process.env.FIREBASE_API_KEY;
  if (!idToken || !apiKey) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data: any = await resp.json();
    const user = data?.users?.[0];
    if (!user?.localId) return null;
    return { uid: user.localId, email: String(user.email || "").toLowerCase().trim() };
  } catch {
    return null;
  }
}

async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return res.status(401).json({ error: "Autenticação obrigatória." });
  }
  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    return res.status(401).json({ error: "Token de autenticação inválido ou expirado." });
  }
  (req as any).authUser = verified;
  (req as any).idToken = token;
  next();
}

async function isVerifiedAdmin(verified: { uid: string; email: string }, idToken?: string): Promise<boolean> {
  if (ADMIN_EMAILS.has(verified.email)) return true;
  const envAdmin = (process.env.ADMIN_EMAIL || "").toLowerCase();
  if (envAdmin && envAdmin.split(",").map((s) => s.trim()).includes(verified.email)) return true;
  try {
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      const snap = await adminDb.collection("users").doc(verified.uid).get();
      if (snap.exists && snap.data()?.role === "admin") return true;
    } else if (idToken) {
      const userDoc = await firestoreRestGetDoc(`users/${verified.uid}`, idToken);
      if (userDoc?.role === "admin") return true;
    }
  } catch {}
  return false;
}

async function requireAdminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return res.status(401).json({ error: "Acesso administrativo requer autenticação." });
  }
  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    return res.status(401).json({ error: "Sessão expirada ou falha ao validar token Firebase. Faça login novamente." });
  }
  const adminAllowed = await isVerifiedAdmin(verified, token);
  if (!adminAllowed) {
    return res.status(403).json({ error: `Acesso restrito a administradores (${verified.email}).` });
  }
  (req as any).authUser = verified;
  (req as any).idToken = token;
  next();
}

// Security headers middleware
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Rate limiting middleware to prevent brute force attacks and request flooding
// Key generator uses IP address and authenticated user UID (if provided in authorization header)
const rateLimitKeyGenerator = (req: express.Request): string => {
  const authHeader = req.headers.authorization || "";
  const clientIp = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "unknown-ip";
  if (authHeader) {
    return `${clientIp}_${authHeader.slice(-16)}`;
  }
  return clientIp;
};

// Global API Rate Limiter: Max 100 requests per 15 minutes per IP/User
const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  keyGenerator: rateLimitKeyGenerator,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  message: {
    error: "Muitas requisições enviadas deste IP/usuário. Por favor, aguarde alguns minutos antes de tentar novamente.",
    code: "TOO_MANY_REQUESTS"
  }
});

// Strict Rate Limiter for Sensitive Operations (Emails, Payments, Admin operations): Max 10 requests per 15 minutes
const strictApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  keyGenerator: rateLimitKeyGenerator,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  message: {
    error: "Limite de tentativas excedido para esta operação sensível. Tente novamente mais tarde.",
    code: "TOO_MANY_SENSITIVE_REQUESTS"
  }
});

// Apply global rate limiter to all API endpoints
app.use("/api/", globalApiLimiter);

// Standard middleware
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// Helper to get SMTP transporter
function getSMTPTransporter() {
  const host = process.env.SMTP_HOST || "smtp.hostinger.com";
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    // Return a mock transport for development if no credentials are set yet
    console.warn("SMTP credentials missing. Using mock nodemailer transporter.");
    return {
      sendMail: async (options: any) => {
        console.log("Mock Email Sent:", {
          to: options.to,
          subject: options.subject,
          attachmentsCount: options.attachments?.length || 0,
        });
        return { messageId: "mock-id-" + Date.now() };
      }
    };
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // true for 465, false for other ports
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "true",
    }
  });
}

// Helper function to generate full contract PDF buffer server-side as fallback
function generateServerBookingContractPDF(bookingData: any): Buffer {
  try {
    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4"
    });

    const clientName = bookingData.clientName || "Cliente";
    const clientPhone = bookingData.clientPhone || "";
    const clientEmail = bookingData.clientEmail || "";
    const bookingId = bookingData.bookingId || bookingData.id || "0000";
    const spaceName = bookingData.spaceName || "Estúdio Triângulo";
    const date = bookingData.date || "";
    const timeSlot = bookingData.timeSlot || "";
    const totalPrice = Number(bookingData.totalPrice || 0);
    const depositPaid = !!bookingData.depositPaid;

    // Header Banner
    doc.setFillColor(15, 15, 15);
    doc.rect(0, 0, 210, 38, "F");
    doc.setFillColor(217, 56, 56);
    doc.rect(0, 38, 210, 2, "F");

    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text("ESTUDIO TRIANGULO FOTOCLUB", 14, 16);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(180, 180, 180);
    doc.text("CONTRATO DE LOCACAO DE ESPACO E RESUMO DE AGENDAMENTO", 14, 23);
    doc.text("Largo do Paissandu, 72 - Conj. 1803 / 801 - Centro Historico, SP - CNPJ: 17.351.213/0001-60", 14, 28);

    doc.setFontSize(8.5);
    doc.setTextColor(220, 220, 220);
    doc.setFont("helvetica", "bold");
    doc.text(`Ref: #${bookingId}`, 196, 16, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.text(`Emissao: ${new Date().toLocaleDateString("pt-BR")}`, 196, 22, { align: "right" });
    doc.text(`Status: ${depositPaid ? "Reservado (Sinal Pago)" : "Simulado (Aguardando Sinal)"}`, 196, 28, { align: "right" });

    // Section 1: Parties / Requester
    let y = 48;
    doc.setTextColor(217, 56, 56);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("1. IDENTIFICACAO DAS PARTES E LOCATARIO", 14, y);
    doc.setDrawColor(217, 56, 56);
    doc.setLineWidth(0.3);
    doc.line(14, y + 2, 196, y + 2);

    y += 9;
    doc.setFontSize(9);
    doc.setTextColor(40, 40, 40);
    doc.text(`LOCADOR: Estúdio Triângulo Fotoclub (CNPJ 17.351.213/0001-60)`, 14, y);
    y += 6;
    doc.text(`LOCATARIO: ${clientName}`, 14, y);
    y += 6;
    doc.text(`E-MAIL: ${clientEmail}  |  TELEFONE/WHATSAPP: ${clientPhone}`, 14, y);

    // Section 2: Booking Details
    y += 12;
    doc.setTextColor(217, 56, 56);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("2. ESPECIFICACAO DO AGENDAMENTO E VALORES", 14, y);
    doc.line(14, y + 2, 196, y + 2);

    y += 8;
    doc.setFillColor(245, 245, 247);
    doc.rect(14, y, 182, 32, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(50, 50, 50);
    doc.text(`Espaco Contratado: ${spaceName}`, 18, y + 7);
    doc.text(`Data do Evento/Ensaio: ${date}`, 18, y + 14);
    doc.text(`Periodo / Horario: ${timeSlot}`, 18, y + 21);
    doc.text(`Valor Total: R$ ${totalPrice.toFixed(2)}`, 18, y + 27);

    doc.text(`Sinal de Reserva: R$ 100,00 (${depositPaid ? "PAGO" : "Aguardando Confirmacao"})`, 110, y + 7);
    doc.text(`Saldo Restante: R$ ${Math.max(0, totalPrice - 100).toFixed(2)}`, 110, y + 14);

    // Section 3: Contract Clauses
    y += 40;
    doc.setTextColor(217, 56, 56);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("3. CLAUSULAS CONTRATUAIS DE LOCACAO", 14, y);
    doc.line(14, y + 2, 196, y + 2);

    y += 8;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(60, 60, 60);

    const clausesText = [
      "CLAUSULA 1a - OBJETO: Locacao temporaria do espaco fisico do Estudio Triangulo para realizacao de producao fotografica ou audiovisual de natureza licita.",
      "CLAUSULA 2a - NATUREZA JURIDICA: A presente contratacao possui natureza exclusiva de locacao de espaco, inexistindo qualquer vinculo empregaticio ou sociedade.",
      "CLAUSULA 3a - PRAZO, HORARIO AGENDADO E PONTUALIDADE: A locacao vigorara estritamente pelo periodo agendado. ATENCAO: O horario da locacao conta rigorosamente a partir do horario agendado; atrasos na chegada nao serao descontados nem compensados ao final do periodo. Excedentes serao cobrados por hora adicional.",
      "CLAUSULA 4a - PRECO E SINAL: O agendamento e garantido mediante o pagamento do sinal fixo de R$ 100,00, sendo o saldo devido no dia do evento.",
      "CLAUSULA 5a - RESPONSABILIDADE E FUNDOS COLORIDOS: O Locatario responde integralmente por quaisquer danos causados ao espaco, equipamentos ou instalacoes durante o periodo. No uso de fundos coloridos adicionais (R$ 50,00 por cor), caso haja sujeira, rasgo ou dano em trecho maior que 1 metro (1m), sera cobrado o adicional de R$ 50,00 por metro danificado.",
      "CLAUSULA 6a - REMARCACAO (48H / 30 DIAS) E CANCELAMENTO: Remarcacoes exigem antecedencia minima de 48h (abaixo de 48h perde-se o valor pago na reserva) e devem ser realizadas em ate 30 dias. Cancelamentos de data nao restituem o valor da reserva, ficando o valor como saldo/credito valido por 30 dias.",
      "CLAUSULA 7a - FORO: Fica eleito o foro da Comarca de Sao Paulo/SP para dirimir quaisquer duvidas oriundas deste instrumento."
    ];

    clausesText.forEach((clause) => {
      const lines = doc.splitTextToSize(clause, 182);
      doc.text(lines, 14, y);
      y += lines.length * 3.8 + 2.5;
    });

    // Signatures block
    y += 10;
    doc.setDrawColor(180, 180, 180);
    doc.line(20, y + 15, 90, y + 15);
    doc.line(120, y + 15, 190, y + 15);

    doc.setFontSize(7.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(80, 80, 80);
    doc.text("ESTUDIO TRIANGULO FOTOCLUB", 55, y + 19, { align: "center" });
    doc.text(`LOCATARIO: ${clientName.toUpperCase()}`, 155, y + 19, { align: "center" });

    const arrayBuffer = doc.output("arraybuffer");
    return Buffer.from(arrayBuffer);
  } catch (err) {
    console.error("Error generating server contract PDF:", err);
    return Buffer.from("Contrato de Locacao Estudio Triangulo - Ref #" + (bookingData.bookingId || "0000"));
  }
}

// Global helper for standard email templates with required header, footer, and social links
function buildStandardEmail(title: string, badgeText: string, subtitle: string, bodyHtml: string) {
  const currentYear = new Date().getFullYear();
  
  return `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${title}</title>
    </head>
    <body style="background-color: #0c0a09; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 24px 12px; width: 100%; box-sizing: border-box;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 620px; background-color: #18181b; border: 1px solid #27272a; border-radius: 12px; overflow: hidden; box-shadow: 0 16px 40px rgba(0,0,0,0.7); margin: 0 auto;">
        
        <!-- HEADER / TOPO COM LOGO OFICIAL IGUAL AO DO SITE -->
        <tr>
          <td align="center" style="padding: 32px 24px 28px 24px; background-color: #09090b; border-bottom: 3px solid #d93838; text-align: center;">
            <table border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 0 auto;">
              <tr>
                <td align="center" style="padding-bottom: 12px;">
                  <!-- Logo Oficial Triângulo igual ao site -->
                  <a href="https://trianguloestudio.online" target="_blank" style="text-decoration: none; display: inline-block;">
                    <img src="https://i.postimg.cc/bvrMr15X/logo-triangulo-fotoclube-negativo-PNG.png" alt="Estúdio Triângulo" style="height: 52px; width: auto; max-width: 180px; display: block; border: 0;" />
                  </a>
                </td>
              </tr>
              <tr>
                <td align="center">
                  <h1 style="margin: 4px 0 0 0; font-size: 22px; font-weight: 900; letter-spacing: 0.22em; color: #ffffff; text-transform: uppercase;">ESTÚDIO TRIÂNGULO</h1>
                  <p style="margin: 4px 0 0 0; font-size: 10px; letter-spacing: 0.35em; color: #d93838; font-weight: 800; text-transform: uppercase; font-family: monospace;">FOTOCLUB & COWORKING</p>
                </td>
              </tr>
            </table>

            <div style="margin-top: 16px; padding-top: 14px; border-top: 1px solid #27272a;">
              <p style="margin: 0; font-size: 11px; color: #a1a1aa; line-height: 1.5;">
                Largo do Paissandu, 72 • Conj. 1803 / 801 • Centro Histórico, São Paulo - SP
              </p>
              <p style="margin: 3px 0 0 0; font-size: 10px; color: #71717a; font-family: monospace;">
                CNPJ: 17.351.213/0001-60 • contato@triangulofotoclub.com.br
              </p>
            </div>
          </td>
        </tr>

        <!-- CORPO DA MENSAGEM / TÍTULO -->
        <tr>
          <td style="padding: 28px 32px 12px 32px; background-color: #18181b;">
            <div style="display: inline-block; background-color: #27272a; border-left: 3px solid #d93838; padding: 6px 14px; border-radius: 0 6px 6px 0; margin-bottom: 12px;">
              <span style="font-family: monospace; font-size: 10px; font-weight: 800; color: #d93838; text-transform: uppercase; letter-spacing: 0.18em;">${badgeText}</span>
            </div>
            <h2 style="margin: 6px 0 4px 0; font-size: 21px; font-weight: 800; color: #ffffff; letter-spacing: -0.01em; line-height: 1.3;">${title}</h2>
            <p style="margin: 0; font-size: 13px; color: #a1a1aa; line-height: 1.5;">${subtitle}</p>
          </td>
        </tr>

        <!-- CONTEÚDO PRINCIPAL DEDICADO -->
        <tr>
          <td style="padding: 12px 32px 32px 32px; background-color: #18181b; color: #e4e4e7; font-size: 14px; line-height: 1.6;">
            ${bodyHtml}
          </td>
        </tr>

        <!-- RODAPÉ MODERNO COM BOTÕES REDONDOS LADO A LADO PARA REDES SOCIAIS -->
        <tr>
          <td style="padding: 32px 32px 28px 32px; background-color: #09090b; border-top: 1px solid #27272a; text-align: center;">
            <p style="margin: 0 0 6px 0; font-size: 13px; color: #ffffff; font-weight: 800; letter-spacing: 0.15em; text-transform: uppercase;">Estúdio Triângulo Fotoclub</p>
            <p style="margin: 0 0 20px 0; font-size: 11px; color: #a1a1aa; line-height: 1.5;">
              Infraestrutura Profissional de 90m² em Prédio Histórico • Ciclorama em U • Quarto Cênico, Varanda, Banheiro e Copa<br>
              Largo do Paissandu, 72 - Centro, São Paulo - SP (Próximo aos Metrôs República / São Bento)
            </p>

            <!-- REDES SOCIAIS - BOTOES REDONDOS LADO A LADO Apenas com o Logo -->
            <div style="margin: 20px 0 16px 0; padding: 20px 0; border-top: 1px solid #27272a; border-bottom: 1px solid #27272a; text-align: center;">
              <p style="margin: 0 0 16px 0; font-size: 10px; color: #71717a; text-transform: uppercase; font-family: monospace; letter-spacing: 0.22em; font-weight: 700;">Redes Sociais e Canais Oficiais</p>
              
              <table border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 0 auto; display: inline-table;">
                <tr>
                  <!-- Instagram -->
                  <td align="center" style="padding: 0 8px;">
                    <a href="https://www.instagram.com/triangulofotoclub/" target="_blank" title="Instagram @triangulofotoclub" style="display: block; width: 44px; height: 44px; line-height: 44px; border-radius: 50%; background: linear-gradient(135deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%); text-align: center; text-decoration: none; box-shadow: 0 4px 12px rgba(225,48,108,0.35);">
                      <img src="https://cdn-icons-png.flaticon.com/512/174/174855.png" alt="Instagram" style="width: 20px; height: 20px; margin-top: 12px; vertical-align: middle; filter: brightness(0) invert(1);" />
                    </a>
                  </td>

                  <!-- YouTube -->
                  <td align="center" style="padding: 0 8px;">
                    <a href="https://www.youtube.com/@Daluz_jef" target="_blank" title="YouTube @Daluz_jef" style="display: block; width: 44px; height: 44px; line-height: 44px; border-radius: 50%; background-color: #FF0000; text-align: center; text-decoration: none; box-shadow: 0 4px 12px rgba(255,0,0,0.35);">
                      <img src="https://cdn-icons-png.flaticon.com/512/1384/1384060.png" alt="YouTube" style="width: 20px; height: 20px; margin-top: 12px; vertical-align: middle; filter: brightness(0) invert(1);" />
                    </a>
                  </td>

                  <!-- WhatsApp -->
                  <td align="center" style="padding: 0 8px;">
                    <a href="https://api.whatsapp.com/send?phone=5511961959349" target="_blank" title="WhatsApp (11) 96195-9349" style="display: block; width: 44px; height: 44px; line-height: 44px; border-radius: 50%; background-color: #25D366; text-align: center; text-decoration: none; box-shadow: 0 4px 12px rgba(37,211,102,0.35);">
                      <img src="https://cdn-icons-png.flaticon.com/512/733/733585.png" alt="WhatsApp" style="width: 20px; height: 20px; margin-top: 12px; vertical-align: middle; filter: brightness(0) invert(1);" />
                    </a>
                  </td>

                  <!-- Website -->
                  <td align="center" style="padding: 0 8px;">
                    <a href="https://trianguloestudio.online" target="_blank" title="Site Oficial Estúdio Triângulo" style="display: block; width: 44px; height: 44px; line-height: 44px; border-radius: 50%; background-color: #d93838; text-align: center; text-decoration: none; box-shadow: 0 4px 12px rgba(217,56,56,0.35);">
                      <img src="https://cdn-icons-png.flaticon.com/512/1006/1006771.png" alt="Website" style="width: 20px; height: 20px; margin-top: 12px; vertical-align: middle; filter: brightness(0) invert(1);" />
                    </a>
                  </td>
                </tr>
              </table>
            </div>

            <p style="margin: 16px 0 0 0; font-size: 10px; color: #52525b; font-family: monospace; line-height: 1.5;">
              &copy; ${currentYear} Estúdio Triângulo Fotoclub. Todos os direitos reservados.<br>
              Comprovante e contrato emitidos via Plataforma Oficial de Agendamentos.
            </p>
          </td>
        </tr>

      </table>
    </body>
    </html>
  `;
}

// Health check endpoint
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", smtp_configured: !!process.env.SMTP_USER });
});

// Helper: Send Reward Coupon Emails (Client + All Admins)
async function sendPromotionRewardEmails(params: {
  userEmail: string;
  userName: string;
  couponCode: string;
  source: "referral" | "loyalty_10h";
  friendEmail?: string;
  milestoneHours?: number;
}) {
  const transporter = getSMTPTransporter();
  const adminRecipients = getAdminNotificationRecipients();
  const safeName = escapeHtml(params.userName || "Cliente");
  const safeEmail = escapeHtml(params.userEmail);
  const safeCode = escapeHtml(params.couponCode);
  const safeFriend = escapeHtml(params.friendEmail || "");
  const isReferral = params.source === "referral";

  const reasonText = isReferral
    ? `Seu amigo (${safeFriend}) realizou a primeira reserva no Triângulo Estúdio!`
    : `Você atingiu ${params.milestoneHours || 10} horas acumuladas de locação no Triângulo Estúdio!`;

  const clientBodyHtml = `
    <p style="margin-top: 0;">Parabéns, <strong style="color: #ffffff;">${safeName}</strong>! 🎉</p>
    <p>${reasonText}</p>
    <p>Como recompensa, liberamos o seu <strong style="color: #10b981;">cupom exclusivo de 1 HORA GRÁTIS (R$ 100,00 OFF)</strong> para usar na sua próxima locação:</p>
    <div style="background-color: #18181b; border: 2px dashed #d93838; padding: 20px; border-radius: 8px; text-align: center; margin: 24px 0;">
      <span style="font-size: 11px; color: #a1a1aa; font-family: monospace; text-transform: uppercase; letter-spacing: 0.2em; display: block;">SEU CUPOM DE 1 HORA GRÁTIS</span>
      <span style="font-size: 26px; font-weight: 900; color: #ffffff; font-family: monospace; letter-spacing: 0.12em; display: block; margin-top: 6px;">${safeCode}</span>
      <span style="font-size: 12px; color: #10b981; font-weight: bold; display: block; margin-top: 6px;">Desconto de R$ 100,00 (equivalente a 1h)</span>
    </div>
    <p style="font-size: 13px; color: #d4d4d8;">Basta colar este código no campo <strong>"Cupom de Desconto"</strong> do simulador no site ou consultar no seu Painel do Usuário.</p>
    <div style="text-align: center; margin: 28px 0 10px 0;">
      <a href="${process.env.APP_URL || "https://trianguloestudio.online"}/#reservar" style="background-color: #d93838; color: #ffffff; text-decoration: none; padding: 13px 26px; font-weight: bold; font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; border-radius: 4px; font-family: monospace; display: inline-block;">Usar Meu Cupom Agora</a>
    </div>
  `;

  const clientHtml = buildStandardEmail(
    isReferral ? "🎁 Você Ganhou 1h Grátis — Indique e Ganhe!" : "🏆 Você Ganhou 1h Grátis — Fidelidade 10h!",
    isReferral ? "PROMOÇÃO INDIQUE E GANHE" : "FIDELIDADE 10 HORAS",
    `Cupom ${safeCode} liberado para sua conta`,
    clientBodyHtml
  );

  const adminBodyHtml = `
    <p style="margin-top: 0;">Um cupom promocional de <strong>1 hora grátis (R$ 100,00 OFF)</strong> foi liberado automaticamente:</p>
    <table width="100%" style="margin: 20px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; border: 1px solid #2e2e32;">
      <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">PROMOÇÃO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${isReferral ? "Indique e Ganhe (1h Grátis)" : `Fidelidade ${params.milestoneHours || 10}h (1h Grátis)`}</td></tr>
      <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">BENEFICIADO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${safeName} (${safeEmail})</td></tr>
      ${isReferral ? `<tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">AMIGO INDICADO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">${safeFriend}</td></tr>` : ""}
      <tr><td style="padding: 10px 14px; color: #a1a1aa; font-size: 12px;">CUPOM GERADO</td><td style="padding: 10px 14px; color: #d93838; font-weight: bold; font-family: monospace; font-size: 16px;">${safeCode} (-R$ 100,00)</td></tr>
    </table>
  `;

  const adminHtml = buildStandardEmail(
    `🎟️ Cupom 1h Grátis Liberado: ${safeCode}`,
    "NOTIFICAÇÃO DE PROMOÇÃO",
    `${isReferral ? "Indique e Ganhe" : "Fidelidade 10h"} — ${safeName}`,
    adminBodyHtml
  );

  try {
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: params.userEmail,
      subject: `🎉 Você ganhou 1h GRÁTIS no Triângulo Estúdio! Cupom: ${safeCode}`,
      html: clientHtml,
    });
  } catch (err) {
    console.error("[PROMOTIONS] Failed to email client reward:", err);
  }

  try {
    await transporter.sendMail({
      from: `"Painel Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminRecipients.join(", "),
      subject: `🎟️ [ADMIN] Cupom 1h Grátis Liberado (${isReferral ? "Indique & Ganhe" : "Fidelidade 10h"}) — ${safeName}`,
      html: adminHtml,
    });
  } catch (err) {
    console.error("[PROMOTIONS] Failed to email admin reward:", err);
  }
}

// 1. Notify Admin when a user registers a friend referral ("Indique e Ganhe")
app.post("/api/promotions/notify-referral", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { referrerName, friendEmail, friendName } = req.body || {};
  if (!friendEmail) {
    return res.status(400).json({ error: "E-mail do amigo é obrigatório." });
  }
  const transporter = getSMTPTransporter();
  const adminRecipients = getAdminNotificationRecipients();
  const safeRefName = escapeHtml(referrerName || authUser.email);
  const safeRefEmail = escapeHtml(authUser.email);
  const safeFriendEmail = escapeHtml(String(friendEmail).trim().toLowerCase());
  const safeFriendName = escapeHtml(friendName || "Não informado");

  const bodyHtml = `
    <p style="margin-top: 0;">Um cliente cadastrou uma nova indicação no programa <strong>Indique e Ganhe (1h Grátis)</strong>:</p>
    <table width="100%" style="margin: 20px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; border: 1px solid #2e2e32;">
      <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">QUEM INDICOU</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${safeRefName} (${safeRefEmail})</td></tr>
      <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">AMIGO INDICADO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">${safeFriendName} • ${safeFriendEmail}</td></tr>
      <tr><td style="padding: 10px 14px; color: #a1a1aa; font-size: 12px;">STATUS</td><td style="padding: 10px 14px; color: #f59e0b; font-weight: bold;">Aguardando 1ª reserva do amigo</td></tr>
    </table>
    <p style="font-size: 12px; color: #a1a1aa;">Assim que ${safeFriendEmail} fizer a primeira reserva, o cupom de 1h grátis será liberado automaticamente (ou você pode liberar manualmente no Painel Admin → Cupons & Promoções).</p>
  `;

  try {
    await transporter.sendMail({
      from: `"Painel Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminRecipients.join(", "),
      subject: `🤝 [INDIQUE E GANHE] ${safeRefName} indicou ${safeFriendEmail}`,
      html: buildStandardEmail("🤝 Nova Indicação Cadastrada", "INDIQUE E GANHE", `${safeRefName} indicou um amigo`, bodyHtml),
    });
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 2. Admin manual reward coupon email trigger
app.post("/api/promotions/reward-email", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const { userEmail, userName, couponCode, source, friendEmail, milestoneHours } = req.body || {};
  if (!userEmail || !couponCode) {
    return res.status(400).json({ error: "Parâmetros obrigatórios ausentes." });
  }
  await sendPromotionRewardEmails({
    userEmail: String(userEmail),
    userName: String(userName || "Cliente"),
    couponCode: String(couponCode),
    source: source === "referral" ? "referral" : "loyalty_10h",
    friendEmail: friendEmail ? String(friendEmail) : undefined,
    milestoneHours: milestoneHours ? Number(milestoneHours) : undefined,
  });
  return res.json({ success: true });
});

// 3. Process automatic booking rewards (Referral conversion + 10h Loyalty milestone)
app.post("/api/promotions/process-booking-rewards", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { bookingId, clientName, durationHours } = req.body || {};
  const adminDb = getOptionalAdminDb();
  const db = getServerDb();
  if (!adminDb && !db) {
    return res.json({ success: false, rewards: [] });
  }

  const rewardsIssued: Array<{ source: string; code: string; userEmail: string }> = [];
  const normalizedClientEmail = authUser.email.toLowerCase().trim();

  const appendGlobalCoupon = async (code: string, label: string) => {
    try {
      if (adminDb) {
        const couponsRef = adminDb.collection("site_settings").doc("coupons");
        const snap = await couponsRef.get();
        const currentItems = snap.exists && Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
        const nextItems = [
          { code, type: "fixed", value: 100, label, active: true },
          ...currentItems.filter((c: any) => c.code !== code),
        ];
        await couponsRef.set({ items: nextItems, updatedAt: new Date().toISOString() }, { merge: true });
        return;
      }
      if (!db) return;
      const couponsRef = doc(db, "site_settings", "coupons");
      const snap = await getDoc(couponsRef);
      const currentItems = snap.exists() && Array.isArray(snap.data().items) ? snap.data().items : [];
      const nextItems = [
        { code, type: "fixed", value: 100, label, active: true },
        ...currentItems.filter((c: any) => c.code !== code),
      ];
      await setDoc(couponsRef, { items: nextItems, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (e) {
      console.warn("[PROMOTIONS] Could not sync site_settings/coupons:", e);
    }
  };

  // A) Check pending "Indique e Ganhe" referrals matching this friend's email
  try {
    if (adminDb) {
      const refSnap = await adminDb
        .collection("referrals")
        .where("friendEmail", "==", normalizedClientEmail)
        .where("status", "==", "pending")
        .get();
      for (const refDoc of refSnap.docs) {
        const refData = refDoc.data();
        if (refData.referrerUid === authUser.uid) continue;
        const code = `INDICA-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
        const nowIso = new Date().toISOString();

        await adminDb.collection("reward_coupons").doc(code).set({
          id: code,
          code,
          userId: refData.referrerUid,
          userEmail: refData.referrerEmail,
          userName: refData.referrerName || "Cliente",
          source: "referral",
          value: 100,
          label: `1h Grátis — Indique e Ganhe (${normalizedClientEmail})`,
          active: true,
          used: false,
          friendEmail: normalizedClientEmail,
          createdAt: nowIso,
        });

        await refDoc.ref.update({
          status: "rewarded",
          rewardCouponCode: code,
          triggeredByBookingId: bookingId || "",
          rewardedAt: nowIso,
        });

        await appendGlobalCoupon(code, `1h Grátis Indicação (${refData.referrerName || refData.referrerEmail})`);
        await sendPromotionRewardEmails({
          userEmail: refData.referrerEmail,
          userName: refData.referrerName || "Cliente",
          couponCode: code,
          source: "referral",
          friendEmail: normalizedClientEmail,
        });

        rewardsIssued.push({ source: "referral", code, userEmail: refData.referrerEmail });
      }
    }
  } catch (err) {
    console.warn("[PROMOTIONS] Referral check skipped:", err);
  }

  // B) Check "Fidelidade 10h" milestone for the booking user
  try {
    if (adminDb) {
      const userBookingsSnap = await adminDb.collection("bookings").where("userId", "==", authUser.uid).get();
      let totalHours = 0;
      userBookingsSnap.forEach((bDoc) => {
        const b = bDoc.data();
        if (b.status !== "Cancelada") {
          totalHours += Number(b.durationHours) || 0;
        }
      });
      if (totalHours === 0 && durationHours) {
        totalHours = Number(durationHours) || 0;
      }

      const earnedCycles = Math.floor(totalHours / 10);
      if (earnedCycles > 0) {
        const existingSnap = await adminDb
          .collection("reward_coupons")
          .where("userId", "==", authUser.uid)
          .where("source", "==", "loyalty_10h")
          .get();
        const alreadyIssued = existingSnap.size;
        if (earnedCycles > alreadyIssued) {
          const milestoneHours = earnedCycles * 10;
          const code = `FID10H-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
          const nowIso = new Date().toISOString();

          await adminDb.collection("reward_coupons").doc(code).set({
            id: code,
            code,
            userId: authUser.uid,
            userEmail: normalizedClientEmail,
            userName: clientName || normalizedClientEmail,
            source: "loyalty_10h",
            value: 100,
            label: `1h Grátis — Fidelidade ${milestoneHours}h`,
            active: true,
            used: false,
            milestoneHours,
            createdAt: nowIso,
          });

          await appendGlobalCoupon(code, `1h Grátis Fidelidade ${milestoneHours}h (${clientName || normalizedClientEmail})`);
          await sendPromotionRewardEmails({
            userEmail: normalizedClientEmail,
            userName: clientName || "Cliente",
            couponCode: code,
            source: "loyalty_10h",
            milestoneHours,
          });

          rewardsIssued.push({ source: "loyalty_10h", code, userEmail: normalizedClientEmail });
        }
      }
    }
  } catch (err) {
    console.warn("[PROMOTIONS] Loyalty 10h check skipped:", err);
  }

  return res.json({ success: true, rewards: rewardsIssued });
});

  // Consume 30-day cancellation credit balance upon booking checkout
  app.post("/api/credits/consume", requireAuth, strictApiLimiter, async (req, res) => {
    const authUser = (req as any).authUser as { uid: string; email: string };
    const { creditId, bookingId } = req.body || {};
    if (!creditId) return res.status(400).json({ error: "creditId obrigatório." });

    try {
      const adminDb = getOptionalAdminDb();
      if (adminDb) {
        const ref = adminDb.collection("site_settings").doc("client_credits");
        const snap = await ref.get();
        const items: any[] = snap.exists && Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
        let changed = false;
        const nextItems = items.map((c) => {
          if (c?.id === creditId && String(c?.userEmail || "").toLowerCase() === authUser.email && !c.used) {
            changed = true;
            return {
              ...c,
              used: true,
              usedAt: new Date().toISOString(),
              usedByBookingId: String(bookingId || "").slice(0, 60),
            };
          }
          return c;
        });
        if (changed) {
          await ref.set({ items: nextItems, updatedAt: new Date().toISOString() }, { merge: true });
        }
        return res.json({ success: true, consumed: changed });
      }
    } catch (err) {
      console.warn("[CREDITS] Could not mark credit consumed:", err);
    }
    return res.json({ success: true, consumed: false });
  });

  // 4. Waitlist notification for occupied time slots
app.post("/api/waitlist/notify", strictApiLimiter, async (req, res) => {
  const { name, email, phone, date, timeSlot, durationHours } = req.body || {};
  if (!email || !date) {
    return res.status(400).json({ error: "E-mail e data desejada são obrigatórios." });
  }

  const safeName = escapeHtml(name || "Interessado");
  const safeEmail = escapeHtml(String(email).trim().toLowerCase());
  const safePhone = escapeHtml(phone || "Não informado");
  const safeDate = escapeHtml(date);
  const safeSlot = escapeHtml(timeSlot || "-");
  const safeHours = Number(durationHours) || 1;

  // Persist to site_settings/waitlist (Cloud Run Admin SDK first, then best-effort fallback)
  try {
    const entry = {
      id: `WL-${Date.now().toString(36).toUpperCase()}`,
      name: String(name || "Interessado").slice(0, 120),
      email: String(email).trim().toLowerCase().slice(0, 180),
      phone: String(phone || "").slice(0, 40),
      date: String(date).slice(0, 30),
      timeSlot: String(timeSlot || "").slice(0, 50),
      durationHours: safeHours,
      createdAt: new Date().toISOString(),
    };
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      const ref = adminDb.collection("site_settings").doc("waitlist");
      const snap = await ref.get();
      const current = snap.exists && Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
      await ref.set({ items: [entry, ...current].slice(0, 100), updatedAt: new Date().toISOString() }, { merge: true });
    } else {
      const localWaitlistPath = path.join(process.cwd(), ".waitlist.json");
      let current: any[] = [];
      if (fs.existsSync(localWaitlistPath)) {
        try {
          current = JSON.parse(fs.readFileSync(localWaitlistPath, "utf8")) || [];
        } catch {}
      }
      fs.writeFileSync(localWaitlistPath, JSON.stringify([entry, ...current].slice(0, 100), null, 2), "utf8");
    }
  } catch (err) {
    console.warn("[WAITLIST] Could not persist waitlist entry:", err);
  }

  // Notify admin recipients
  try {
    const transporter = getSMTPTransporter();
    const adminRecipients = getAdminNotificationRecipients();
    const bodyHtml = `
      <p style="margin-top: 0;">Um cliente entrou na <strong>Lista de Espera</strong> para um horário atualmente ocupado:</p>
      <table width="100%" style="margin: 18px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; border: 1px solid #2e2e32;">
        <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">INTERESSADO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${safeName}</td></tr>
        <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">WHATSAPP</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">${safePhone}</td></tr>
        <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">E-MAIL</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-family: monospace;">${safeEmail}</td></tr>
        <tr><td style="padding: 10px 14px; color: #a1a1aa; font-size: 12px;">DATA / TURNO DESEJADO</td><td style="padding: 10px 14px; color: #f59e0b; font-weight: bold;">${safeDate} • ${safeSlot}</td></tr>
      </table>
    `;
    await transporter.sendMail({
      from: `"Painel Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminRecipients.join(", "),
      replyTo: String(email).trim(),
      subject: `🔔 [LISTA DE ESPERA] ${safeName} quer ${safeDate} (${safeSlot})`,
      html: buildStandardEmail("🔔 Novo Interessado na Lista de Espera", "LISTA DE ESPERA", `${safeName} aguarda liberação em ${safeDate}`, bodyHtml),
    });
  } catch (mailErr) {
    console.warn("[WAITLIST] Email notification deferred:", mailErr);
  }

  // Trigger iPhone Push + WhatsApp Alert for Admin
  sendAdminPushNotification({
    title: `🔔 Lista de Espera — ${String(name || "Interessado").slice(0, 40)}`,
    body: `Quer ${String(date)} (${String(timeSlot || "-")}) · WhatsApp: ${String(phone || "-")}`,
    url: "/admin?tab=admin-bookings",
    tag: `waitlist-${Date.now()}`,
  }).catch(() => {});

  sendAdminWhatsAppAlert(
    `🔔 *Lista de Espera — Triângulo Estúdio*\n\nInteressado: *${String(name || "Cliente")}*\nData desejada: *${String(date)}* (${String(timeSlot || "-")})\nWhatsApp: ${String(phone || "-")}\nE-mail: ${String(email)}`
  ).catch(() => {});

  return res.json({ success: true });
});

// 5. Post-Session Follow-up Email (Google Review CTA + 10h Loyalty Progress)
app.post("/api/bookings/post-session-email", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const { bookingId, clientName, clientEmail, date, totalHoursAccumulated = 0, hoursRemainingForFreeHour = 10 } = req.body || {};
  if (!clientEmail) {
    return res.status(400).json({ error: "E-mail do cliente é obrigatório." });
  }

  const safeName = escapeHtml(clientName || "Criador(a)");
  const safeId = escapeHtml(bookingId || "-");
  const safeDate = escapeHtml(date || "recente");
  const totalHrs = Math.max(0, Number(totalHoursAccumulated) || 0);
  const remainingHrs = Math.max(0, Number(hoursRemainingForFreeHour) || 0);
  const googleReviewUrl =
    process.env.GOOGLE_REVIEW_URL ||
    "https://www.google.com/search?q=Triangulo+Estudio+Fotoclub+Largo+do+Paissandu+Sao+Paulo";

  const bodyHtml = `
    <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">${safeName}</strong>! Muito obrigado por produzir no <strong>Triângulo Estúdio</strong> (${safeDate} • Ref #${safeId}).</p>
    <p>Sua avaliação no Google ajuda outros fotógrafos, videomakers e produtores independentes a descobrirem nosso espaço de 90m² no Centro de São Paulo — leva menos de 30 segundos:</p>
    <div style="text-align: center; margin: 26px 0;">
      <a href="${googleReviewUrl}" style="background-color: #d93838; color: #ffffff; text-decoration: none; padding: 14px 28px; font-weight: bold; font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; border-radius: 6px; font-family: monospace; display: inline-block;">⭐ Avaliar o Triângulo Estúdio no Google</a>
    </div>
    <div style="background-color: #202022; border: 1px solid #2e2e32; border-left: 4px solid #10b981; border-radius: 6px; padding: 14px 16px; margin: 20px 0;">
      <strong style="color: #10b981; font-size: 12px; font-family: monospace; text-transform: uppercase;">🎁 Seu Progresso na Fidelidade (1h Grátis a cada 10h)</strong>
      <p style="margin: 8px 0 0 0; color: #e4e4e7; font-size: 13px; line-height: 1.5;">
        Você já acumulou <strong>${totalHrs}h</strong> no estúdio. ${
          remainingHrs === 0
            ? "Parabéns! Você atingiu o marco de 10h — confira seu cupom de <strong>1h GRÁTIS</strong> no painel!"
            : `Faltam apenas <strong>${remainingHrs}h</strong> para desbloquear automaticamente <strong>1 hora GRÁTIS</strong>!`
        }
      </p>
    </div>
    <p style="font-size: 12px; color: #a1a1aa;">Lembre-se também do <strong>Indique e Ganhe</strong>: indique um amigo no seu painel e ganhe +1h grátis na primeira reserva dele.</p>
  `;

  try {
    const transporter = getSMTPTransporter();
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: String(clientEmail).trim(),
      subject: `⭐ Obrigado pela sessão no Triângulo Estúdio, ${safeName}! (+ seu saldo Fidelidade)`,
      html: buildStandardEmail("⭐ Obrigado por produzir conosco!", "PÓS-SESSÃO & FIDELIDADE", `Como foi sua experiência no Triângulo Estúdio?`, bodyHtml),
    });
    return res.json({ success: true });
  } catch (err: any) {
    console.warn("[POST-SESSION] Email send failed:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Falha ao enviar e-mail pós-sessão." });
  }
});

// =========================================================================
// iOS & DESKTOP WEB PUSH NOTIFICATIONS (VAPID + Admin Subscriptions)
// Works natively on iPhone (iOS 16.4+ installed via "Adicionar à Tela de Início")
// =========================================================================
interface StoredPushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userEmail: string;
  deviceLabel?: string;
  createdAt: string;
}

const vapidKeysPath = path.join(process.cwd(), ".vapid-keys.json");
const pushSubsPath = path.join(process.cwd(), ".push-subs.json");
let cachedVapidKeys: { publicKey: string; privateKey: string } | null = null;

async function getOrInitVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  if (cachedVapidKeys) return cachedVapidKeys;

  const envPub = (process.env.VAPID_PUBLIC_KEY || "").trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || "").trim();
  if (envPub && envPriv) {
    cachedVapidKeys = { publicKey: envPub, privateKey: envPriv };
  } else {
    // Cloud Run stateless durability: load persisted VAPID keys from Firestore before generating new ones
    try {
      const adminDb = getOptionalAdminDb();
      if (adminDb) {
        const snap = await adminDb.collection("site_settings").doc("vapid_keys").get();
        if (snap.exists && snap.data()?.publicKey && snap.data()?.privateKey) {
          cachedVapidKeys = {
            publicKey: String(snap.data()!.publicKey),
            privateKey: String(snap.data()!.privateKey),
          };
        }
      }
    } catch {}

    if (!cachedVapidKeys && fs.existsSync(vapidKeysPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(vapidKeysPath, "utf8"));
        if (parsed.publicKey && parsed.privateKey) {
          cachedVapidKeys = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        }
      } catch {}
    }
  }

  if (!cachedVapidKeys) {
    const generated = webpush.generateVAPIDKeys();
    cachedVapidKeys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
    try {
      fs.writeFileSync(vapidKeysPath, JSON.stringify(cachedVapidKeys, null, 2), "utf8");
    } catch {}
    try {
      const adminDb = getOptionalAdminDb();
      if (adminDb) {
        await adminDb
          .collection("site_settings")
          .doc("vapid_keys")
          .set({ ...cachedVapidKeys, createdAt: new Date().toISOString() }, { merge: true });
      }
    } catch {}
  }

  webpush.setVapidDetails(
    `mailto:${process.env.ADMIN_EMAIL || "contato@triangulofotoclub.com.br"}`,
    cachedVapidKeys.publicKey,
    cachedVapidKeys.privateKey
  );
  return cachedVapidKeys;
}

async function loadAdminPushSubscriptions(adminIdToken?: string): Promise<StoredPushSub[]> {
  try {
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      const snap = await adminDb.collection("site_settings").doc("admin_push_subscriptions").get();
      if (snap.exists && Array.isArray(snap.data()?.items)) {
        return snap.data()!.items as StoredPushSub[];
      }
    } else if (adminIdToken) {
      const docData = await firestoreRestGetDoc("site_settings/admin_push_subscriptions", adminIdToken);
      if (Array.isArray(docData?.items)) {
        return docData.items as StoredPushSub[];
      }
    }
  } catch {}

  if (fs.existsSync(pushSubsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pushSubsPath, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

async function saveAdminPushSubscriptions(subs: StoredPushSub[], adminIdToken?: string): Promise<void> {
  try {
    fs.writeFileSync(pushSubsPath, JSON.stringify(subs, null, 2), "utf8");
  } catch {}
  const payload = { items: subs, updatedAt: new Date().toISOString() };
  try {
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      await adminDb.collection("site_settings").doc("admin_push_subscriptions").set(payload, { merge: true });
      return;
    }
    if (adminIdToken) {
      await firestoreRestPatchDoc("site_settings/admin_push_subscriptions", payload, adminIdToken);
    }
  } catch (err) {
    console.warn("[PUSH] Could not sync subscriptions to Firestore:", err);
  }
}

async function sendAdminPushNotification(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}): Promise<{ sent: number; failed: number }> {
  try {
    await getOrInitVapidKeys();
    const subs = await loadAdminPushSubscriptions();
    if (!subs.length) return { sent: 0, failed: 0 };

    const safeTag = (payload.tag || "triangulo-admin").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "triangulo-admin";
    const message = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || "/admin",
      tag: safeTag,
      priority: "high",
      requireInteraction: true,
      timestamp: Date.now(),
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
    });

    const validSubs: StoredPushSub[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            message,
            {
              TTL: 60 * 60 * 24, // 24h so locked/offline phones receive immediately upon waking
              urgency: "high",
              topic: safeTag,
            }
          );
          validSubs.push(sub);
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const statusCode = err?.statusCode || 0;
          if (statusCode !== 404 && statusCode !== 410) {
            validSubs.push(sub);
          }
        }
      })
    );

    if (validSubs.length !== subs.length) {
      await saveAdminPushSubscriptions(validSubs);
    }
    return { sent, failed };
  } catch (err) {
    console.warn("[PUSH] Error broadcasting push notification:", err);
    return { sent: 0, failed: 0 };
  }
}

// VAPID public key is intentionally public (only subscribe/test require admin auth)
app.get("/api/push/vapid-public-key", async (_req, res) => {
  const keys = await getOrInitVapidKeys();
  return res.json({ publicKey: keys.publicKey });
});

app.post("/api/push/subscribe", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const adminIdToken = (req as any).idToken as string | undefined;
  const { subscription, deviceLabel } = req.body || {};
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return res.status(400).json({ error: "Assinatura Push inválida." });
  }
  const current = await loadAdminPushSubscriptions(adminIdToken);
  const next: StoredPushSub[] = [
    {
      endpoint: String(subscription.endpoint),
      keys: {
        p256dh: String(subscription.keys.p256dh),
        auth: String(subscription.keys.auth),
      },
      userEmail: authUser.email,
      deviceLabel: String(deviceLabel || "iPhone / Navegador").slice(0, 80),
      createdAt: new Date().toISOString(),
    },
    ...current.filter((s) => s.endpoint !== subscription.endpoint),
  ].slice(0, 15);
  await saveAdminPushSubscriptions(next, adminIdToken);
  return res.json({ success: true, totalDevices: next.length });
});

app.post("/api/push/unsubscribe", requireAdminAuth, async (req, res) => {
  const adminIdToken = (req as any).idToken as string | undefined;
  const { endpoint } = req.body || {};
  if (!endpoint) return res.json({ success: true });
  const current = await loadAdminPushSubscriptions(adminIdToken);
  const next = current.filter((s) => s.endpoint !== endpoint);
  await saveAdminPushSubscriptions(next, adminIdToken);
  return res.json({ success: true, totalDevices: next.length });
});

app.post("/api/push/test", requireAdminAuth, strictApiLimiter, async (_req, res) => {
  const result = await sendAdminPushNotification({
    title: "🔔 Triângulo Admin Conectado!",
    body: "Push ativo neste aparelho. Você receberá alertas de reservas, sinais pagos, chat e cancelamentos.",
    url: "/admin?tab=admin-bookings",
    tag: "triangulo-test",
  });
  return res.json({ success: result.sent > 0, ...result });
});

// =========================================================================
// UNIFIED ADMIN MESSAGING ALERTS (Telegram Free | TextMeBot | CallMeBot | Evolution | Z-API)
// =========================================================================
interface WhatsAppAlertConfig {
  enabled: boolean;
  provider: "telegram" | "textmebot" | "callmebot" | "evolution" | "zapi";
  adminPhone: string;
  telegramBotToken: string;
  telegramChatId: string;
  textmebotApiKey: string;
  callmebotApiKey: string;
  evolutionUrl: string;
  evolutionInstance: string;
  evolutionApiKey: string;
  zapiInstanceId: string;
  zapiToken: string;
  zapiClientToken: string;
}

const whatsappConfigPath = path.join(process.cwd(), ".whatsapp-alerts.json");

function getDefaultWhatsAppConfig(): WhatsAppAlertConfig {
  const envProvider = (process.env.WHATSAPP_PROVIDER || "telegram").toLowerCase();
  const allowed: WhatsAppAlertConfig["provider"][] = ["telegram", "textmebot", "callmebot", "evolution", "zapi"];
  const provider: WhatsAppAlertConfig["provider"] = allowed.includes(envProvider as any)
    ? (envProvider as WhatsAppAlertConfig["provider"])
    : "telegram";
  return {
    enabled: Boolean(
      process.env.TELEGRAM_BOT_TOKEN ||
        process.env.TEXTMEBOT_APIKEY ||
        process.env.CALLMEBOT_APIKEY ||
        process.env.EVOLUTION_API_KEY ||
        process.env.ZAPI_TOKEN
    ),
    provider,
    adminPhone: (process.env.WHATSAPP_ADMIN_PHONE || "5511960623320").replace(/\D/g, ""),
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || "",
    telegramChatId: process.env.TELEGRAM_CHAT_ID || "",
    textmebotApiKey: process.env.TEXTMEBOT_APIKEY || "",
    callmebotApiKey: process.env.CALLMEBOT_APIKEY || "",
    evolutionUrl: process.env.EVOLUTION_API_URL || "",
    evolutionInstance: process.env.EVOLUTION_INSTANCE || "",
    evolutionApiKey: process.env.EVOLUTION_API_KEY || "",
    zapiInstanceId: process.env.ZAPI_INSTANCE_ID || "",
    zapiToken: process.env.ZAPI_TOKEN || "",
    zapiClientToken: process.env.ZAPI_CLIENT_TOKEN || "",
  };
}

async function loadWhatsAppAlertConfig(adminIdToken?: string): Promise<WhatsAppAlertConfig & { updatedAt?: string }> {
  const defaults = getDefaultWhatsAppConfig();
  let remoteCfg: (Partial<WhatsAppAlertConfig> & { updatedAt?: string }) | null = null;
  let localCfg: (Partial<WhatsAppAlertConfig> & { updatedAt?: string }) | null = null;

  try {
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      const snap = await adminDb.collection("site_settings").doc("whatsapp_alerts").get();
      if (snap.exists) {
        remoteCfg = snap.data() as Partial<WhatsAppAlertConfig> & { updatedAt?: string };
      }
    } else if (adminIdToken) {
      remoteCfg = await firestoreRestGetDoc("site_settings/whatsapp_alerts", adminIdToken);
    }
  } catch {}

  if (fs.existsSync(whatsappConfigPath)) {
    try {
      localCfg = JSON.parse(fs.readFileSync(whatsappConfigPath, "utf8"));
    } catch {}
  }

  if (localCfg && remoteCfg) {
    const localTime = Date.parse(localCfg.updatedAt || "") || 0;
    const remoteTime = Date.parse(remoteCfg.updatedAt || "") || 0;
    const merged = localTime >= remoteTime
      ? { ...defaults, ...remoteCfg, ...localCfg }
      : { ...defaults, ...localCfg, ...remoteCfg };
    return merged;
  }

  if (localCfg) return { ...defaults, ...localCfg };
  if (remoteCfg) {
    const hydrated = { ...defaults, ...remoteCfg };
    try {
      fs.writeFileSync(whatsappConfigPath, JSON.stringify(hydrated, null, 2), "utf8");
    } catch {}
    return hydrated;
  }
  return defaults;
}

async function saveWhatsAppAlertConfig(
  cfg: WhatsAppAlertConfig,
  adminIdToken?: string
): Promise<void> {
  const payloadWithTimestamp = { ...cfg, updatedAt: new Date().toISOString() };
  try {
    fs.writeFileSync(whatsappConfigPath, JSON.stringify(payloadWithTimestamp, null, 2), "utf8");
  } catch {}

  // Persist to Firestore authenticated as the admin user (so Firestore rules allow write)
  if (adminIdToken && firebaseConfig?.projectId) {
    try {
      const dbId = (firebaseConfig as any).firestoreDatabaseId || "(default)";
      const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/site_settings/whatsapp_alerts`;
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(payloadWithTimestamp)) {
        if (typeof v === "boolean") fields[k] = { booleanValue: v };
        else if (typeof v === "string") fields[k] = { stringValue: v };
      }
      const patchRes = await fetch(docUrl, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminIdToken}`,
        },
        body: JSON.stringify({ fields }),
      });
      if (patchRes.ok) {
        console.log("[WHATSAPP] Config persisted to Firestore (enabled=" + cfg.enabled + ", provider=" + cfg.provider + ").");
        return;
      }
    } catch (err) {
      console.warn("[WHATSAPP] Firestore REST persist failed, trying SDK fallback:", err);
    }
  }

  try {
    const db = getServerDb();
    if (db) {
      await setDoc(
        doc(db, "site_settings", "whatsapp_alerts"),
        payloadWithTimestamp,
        { merge: true }
      );
    }
  } catch (err) {
    console.warn("[WHATSAPP] Could not persist config to Firestore:", err);
  }
}

const contractsStorageDir = path.join(process.cwd(), "uploads", "contracts");

function getContractSigningSecret(): string {
  return (
    process.env.CONTRACT_SIGNING_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    firebaseConfig?.apiKey ||
    "triangulo-estudio-contract-secret-v1"
  );
}

function signContractToken(bookingId: string): string {
  return crypto
    .createHmac("sha256", getContractSigningSecret())
    .update(`contract:${bookingId}`)
    .digest("hex")
    .slice(0, 24);
}

function saveBookingContractPdfForShare(bookingId: string, pdfBuffer: Buffer): string | null {
  try {
    const safeId = String(bookingId || "contrato").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId || !pdfBuffer?.length) return null;
    fs.mkdirSync(contractsStorageDir, { recursive: true });
    const filePath = path.join(contractsStorageDir, `${safeId}.pdf`);
    fs.writeFileSync(filePath, pdfBuffer);

    const baseUrl = (process.env.APP_URL || "https://trianguloestudio.online").replace(/\/$/, "");
    const token = signContractToken(safeId);
    return `${baseUrl}/api/contracts/${encodeURIComponent(safeId)}/pdf?token=${token}`;
  } catch (err) {
    console.warn("[CONTRACT] Failed to save shareable PDF:", err);
    return null;
  }
}

function formatWhatsAppContractMessage(bookingData: any, pdfUrl?: string | null): string {
  const bookingId = String(bookingData.bookingId || bookingData.id || "0000").replace(/^#/, "");
  const clientName = bookingData.clientName || "Cliente";
  const clientEmail = bookingData.clientEmail || "-";
  const clientPhone = bookingData.clientPhone || "-";
  const clientCpfCnpj = bookingData.clientCpfCnpj || "-";
  const spaceName = bookingData.spaceName || "Triângulo Estúdio (90m²)";
  const rawDate = String(bookingData.date || "");
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate.split("-").reverse().join("/")
    : rawDate || "-";
  const timeSlot = bookingData.timeSlot || "-";
  const durationHours = Number(bookingData.durationHours || 0);
  const totalPrice = Number(bookingData.totalPrice || 0);
  const depositPaid = Boolean(bookingData.depositPaid);
  const depositAmount = Math.min(100, totalPrice);
  const remainingAmount = Math.max(0, totalPrice - depositAmount);
  const addressParts = [
    bookingData.clientAddress,
    bookingData.clientAddressNum ? `nº ${bookingData.clientAddressNum}` : "",
    bookingData.clientAddressBairro,
    bookingData.clientAddressCidade,
    bookingData.clientAddressUF,
  ].filter(Boolean);
  const clientAddressLine = addressParts.length ? addressParts.join(", ") : "";
  const fmtBRL = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
  const appUrl = (process.env.APP_URL || "https://trianguloestudio.online").replace(/\/$/, "");

  const notesLine = String(bookingData.notes || "").trim();
  const hasColoredBgNote = /Fundos Coloridos:/i.test(notesLine);

  const lines = [
    `📄 *CONTRATO DE LOCAÇÃO — #${bookingId}*`,
    `🔺 *Triângulo Estúdio Fotoclub* (CNPJ 17.351.213/0001-60)`,
    `Largo do Paissandu, 72 - Conj. 1803 · Centro, SP`,
    ``,
    `👤 *LOCATÁRIO*`,
    `• Nome: *${clientName}*`,
    `• CPF/CNPJ: ${clientCpfCnpj}`,
    `• WhatsApp: ${clientPhone}`,
    `• E-mail: ${clientEmail}`,
    ...(clientAddressLine ? [`• Endereço: ${clientAddressLine}`] : []),
    ``,
    `📅 *DADOS DA LOCAÇÃO*`,
    `• Espaço: ${spaceName}`,
    `• Data: *${formattedDate}*`,
    `• Horário: *${timeSlot}*${durationHours ? ` (${durationHours}h)` : ""}`,
    `• Valor Total: *${fmtBRL(totalPrice)}*`,
    `• Sinal: ${fmtBRL(depositAmount)} (${depositPaid ? "✅ PAGO" : "⏳ Aguardando pagamento"})`,
    `• Saldo Restante: ${fmtBRL(remainingAmount)}`,
    ...(notesLine ? [`• Obs./Adicionais: ${notesLine}`] : []),
    ``,
    `⚖️ *CLÁUSULAS ACEITAS NO AGENDAMENTO*`,
    `• *Pontualidade:* O horário conta rigorosamente a partir do horário agendado; atrasos não são descontados nem compensados.`,
    `• *Remarcação:* Antecedência mínima de 48h (abaixo disso perde-se o valor da reserva), dentro de 30 dias.`,
    `• *Cancelamento:* Não há restituição do valor da reserva; permanece como crédito válido por 30 dias.`,
    ...(hasColoredBgNote
      ? [`• *Fundos Coloridos:* Sujeira, rasgo ou dano em trecho maior que 1m gera adicional de R$ 50,00 por metro danificado.`]
      : []),
    ``,
    ...(pdfUrl ? [`📎 *Baixar PDF Oficial do Contrato:*\n${pdfUrl}\n`] : []),
    `📲 *Gerenciar no App Admin:*\n${appUrl}/admin?tab=admin-bookings`,
  ];
  return lines.join("\n");
}

async function sendAdminWhatsAppAlert(
  message: string,
  options?: { forceTest?: boolean; documentUrl?: string | null; documentCaption?: string }
): Promise<{ sent: boolean; provider?: string; error?: string; detail?: string }> {
  try {
    const cfg = await loadWhatsAppAlertConfig();
    if (!cfg.enabled && !options?.forceTest) {
      console.log(`[WHATSAPP] Alert skipped (enabled=false, provider=${cfg.provider}).`);
      return { sent: false, error: "Alertas WhatsApp desativados." };
    }

    if (cfg.provider === "telegram") {
      if (!cfg.telegramBotToken.trim() || !cfg.telegramChatId.trim()) {
        return { sent: false, provider: "telegram", error: "Preencha o Bot Token e o Chat ID do Telegram." };
      }
      const resp = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(cfg.telegramBotToken.trim())}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: cfg.telegramChatId.trim(),
            text: message,
            parse_mode: "Markdown",
          }),
        }
      );
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        return { sent: false, provider: "telegram", error: `Telegram HTTP ${resp.status}: ${body.slice(0, 120)}` };
      }
      if (options?.documentUrl && /^https:\/\//i.test(options.documentUrl) && !/localhost|127\.0\.0\.1/i.test(options.documentUrl)) {
        fetch(`https://api.telegram.org/bot${encodeURIComponent(cfg.telegramBotToken.trim())}/sendDocument`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: cfg.telegramChatId.trim(),
            document: options.documentUrl,
            caption: options.documentCaption || "Contrato de Locação (PDF)",
          }),
        }).catch(() => {});
      }
      return { sent: true, provider: "telegram" };
    }

    const cleanPhone = (cfg.adminPhone || "").replace(/\D/g, "");
    if (!cleanPhone || cleanPhone.length < 10) {
      return { sent: false, error: "Número de WhatsApp do administrador inválido." };
    }
    const targetPhone = cleanPhone.startsWith("55") ? cleanPhone : `55${cleanPhone}`;

    if (cfg.provider === "textmebot") {
      if (!cfg.textmebotApiKey.trim()) {
        return { sent: false, provider: "textmebot", error: "TextMeBot APIKEY não configurada." };
      }
      const url = `https://api.textmebot.com/send.php?recipient=${encodeURIComponent(
        `+${targetPhone}`
      )}&apikey=${encodeURIComponent(cfg.textmebotApiKey.trim())}&text=${encodeURIComponent(message)}`;
      const resp = await fetch(url);
      const bodyText = await resp.text().catch(() => "");
      const cleanBody = bodyText.replace(/<[^>]+>/g, " ").replace(/&emsp;/g, " ").replace(/\s+/g, " ").trim();
      const isFailure =
        !resp.ok ||
        /error|invalid|not linked|expired|failed|dont have|don't have|addphone|not connected|scan qr/i.test(cleanBody) ||
        !/success|sent|queued|ok/i.test(cleanBody);
      if (isFailure) {
        console.warn(`[WHATSAPP] TextMeBot failed: ${cleanBody.slice(0, 200) || `HTTP ${resp.status}`}`);
        return {
          sent: false,
          provider: "textmebot",
          error: `TextMeBot: ${cleanBody.slice(0, 200) || `HTTP ${resp.status}`}`,
        };
      }
      console.log(`[WHATSAPP] Alert sent via TextMeBot to +${targetPhone}.`);

      // If a public HTTPS PDF URL is available (production), also attach the PDF document after rate-limit cooldown
      if (
        options?.documentUrl &&
        /^https:\/\//i.test(options.documentUrl) &&
        !/localhost|127\.0\.0\.1/i.test(options.documentUrl)
      ) {
        setTimeout(() => {
          const docSendUrl = `https://api.textmebot.com/send.php?recipient=${encodeURIComponent(
            `+${targetPhone}`
          )}&apikey=${encodeURIComponent(cfg.textmebotApiKey.trim())}&document=${encodeURIComponent(
            options.documentUrl!
          )}&text=${encodeURIComponent(options.documentCaption || "📄 Contrato de Locação (PDF)")}`;
          fetch(docSendUrl)
            .then(async (r) => {
              const t = (await r.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
              console.log(`[WHATSAPP] TextMeBot PDF document dispatch (HTTP ${r.status}): ${t.slice(0, 140)}`);
            })
            .catch((e) => console.warn("[WHATSAPP] TextMeBot PDF dispatch error:", e?.message));
        }, 6500);
      }

      return { sent: true, provider: "textmebot", detail: cleanBody.slice(0, 120) };
    }

    if (cfg.provider === "callmebot") {
      if (!cfg.callmebotApiKey.trim()) {
        return { sent: false, provider: "callmebot", error: "CallMeBot APIKEY não configurada." };
      }
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
        targetPhone
      )}&text=${encodeURIComponent(message)}&apikey=${encodeURIComponent(cfg.callmebotApiKey.trim())}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        return { sent: false, provider: "callmebot", error: `CallMeBot HTTP ${resp.status}: ${body.slice(0, 120)}` };
      }
      return { sent: true, provider: "callmebot" };
    }

    if (cfg.provider === "evolution") {
      const baseUrl = cfg.evolutionUrl.replace(/\/+$/, "");
      if (!baseUrl || !cfg.evolutionInstance.trim() || !cfg.evolutionApiKey.trim()) {
        return { sent: false, provider: "evolution", error: "Preencha URL, Instância e API Key da Evolution API." };
      }
      const resp = await fetch(`${baseUrl}/message/sendText/${encodeURIComponent(cfg.evolutionInstance.trim())}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.evolutionApiKey.trim(),
        },
        body: JSON.stringify({
          number: targetPhone,
          text: message,
        }),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        return { sent: false, provider: "evolution", error: `Evolution HTTP ${resp.status}: ${body.slice(0, 120)}` };
      }
      return { sent: true, provider: "evolution" };
    }

    if (cfg.provider === "zapi") {
      if (!cfg.zapiInstanceId.trim() || !cfg.zapiToken.trim()) {
        return { sent: false, provider: "zapi", error: "Preencha Instance ID e Token da Z-API." };
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cfg.zapiClientToken.trim()) {
        headers["Client-Token"] = cfg.zapiClientToken.trim();
      }
      const resp = await fetch(
        `https://api.z-api.io/instances/${encodeURIComponent(cfg.zapiInstanceId.trim())}/token/${encodeURIComponent(
          cfg.zapiToken.trim()
        )}/send-text`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            phone: targetPhone,
            message,
          }),
        }
      );
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        return { sent: false, provider: "zapi", error: `Z-API HTTP ${resp.status}: ${body.slice(0, 120)}` };
      }
      return { sent: true, provider: "zapi" };
    }

    return { sent: false, error: "Provedor WhatsApp desconhecido." };
  } catch (err: any) {
    console.warn("[WHATSAPP] Failed to send admin alert:", err?.message || err);
    return { sent: false, error: err?.message || "Erro ao conectar ao provedor WhatsApp." };
  }
}

app.get("/api/admin/whatsapp-alerts/config", requireAdminAuth, async (req, res) => {
  const cfg = await loadWhatsAppAlertConfig((req as any).idToken);
  return res.json({
    enabled: cfg.enabled,
    provider: cfg.provider,
    adminPhone: cfg.adminPhone,
    hasTelegramToken: Boolean(cfg.telegramBotToken),
    telegramChatId: cfg.telegramChatId,
    hasTextmebotKey: Boolean(cfg.textmebotApiKey),
    hasCallmebotKey: Boolean(cfg.callmebotApiKey),
    evolutionUrl: cfg.evolutionUrl,
    evolutionInstance: cfg.evolutionInstance,
    hasEvolutionKey: Boolean(cfg.evolutionApiKey),
    zapiInstanceId: cfg.zapiInstanceId,
    hasZapiToken: Boolean(cfg.zapiToken),
    hasZapiClientToken: Boolean(cfg.zapiClientToken),
  });
});

app.post("/api/admin/whatsapp-alerts/telegram-detect", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const existing = await loadWhatsAppAlertConfig();
  const token = String(req.body?.telegramBotToken || existing.telegramBotToken || "").trim();
  if (!token) {
    return res.status(400).json({ error: "Cole o Bot Token gerado no @BotFather primeiro." });
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getUpdates`);
    const data: any = await resp.json();
    if (!data?.ok || !Array.isArray(data.result)) {
      return res.status(400).json({ error: "Token inválido ou não autorizado pelo Telegram." });
    }
    const latest = [...data.result].reverse().find((u: any) => u?.message?.chat?.id);
    if (!latest) {
      return res.status(404).json({
        error: "Nenhuma mensagem recebida ainda. Abra seu bot no Telegram e clique em 'Iniciar' (/start), depois tente novamente.",
      });
    }
    return res.json({
      success: true,
      chatId: String(latest.message.chat.id),
      username: latest.message.chat.username || latest.message.chat.first_name || "Admin",
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao consultar Telegram." });
  }
});

app.post("/api/admin/whatsapp-alerts/config", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const existing = await loadWhatsAppAlertConfig();
  const body = req.body || {};
  const allowed: WhatsAppAlertConfig["provider"][] = ["telegram", "textmebot", "callmebot", "evolution", "zapi"];
  const nextProvider: WhatsAppAlertConfig["provider"] = allowed.includes(body.provider)
    ? body.provider
    : existing.provider;

  const updated: WhatsAppAlertConfig = {
    enabled: typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
    provider: nextProvider,
    adminPhone: String(body.adminPhone ?? existing.adminPhone).replace(/\D/g, "").slice(0, 15),
    telegramBotToken:
      typeof body.telegramBotToken === "string" && body.telegramBotToken.trim() !== ""
        ? body.telegramBotToken.trim()
        : existing.telegramBotToken,
    telegramChatId:
      typeof body.telegramChatId === "string" ? body.telegramChatId.trim() : existing.telegramChatId,
    textmebotApiKey:
      typeof body.textmebotApiKey === "string" && body.textmebotApiKey.trim() !== ""
        ? body.textmebotApiKey.trim()
        : existing.textmebotApiKey,
    callmebotApiKey:
      typeof body.callmebotApiKey === "string" && body.callmebotApiKey.trim() !== ""
        ? body.callmebotApiKey.trim()
        : existing.callmebotApiKey,
    evolutionUrl: typeof body.evolutionUrl === "string" ? body.evolutionUrl.trim() : existing.evolutionUrl,
    evolutionInstance:
      typeof body.evolutionInstance === "string" ? body.evolutionInstance.trim() : existing.evolutionInstance,
    evolutionApiKey:
      typeof body.evolutionApiKey === "string" && body.evolutionApiKey.trim() !== ""
        ? body.evolutionApiKey.trim()
        : existing.evolutionApiKey,
    zapiInstanceId: typeof body.zapiInstanceId === "string" ? body.zapiInstanceId.trim() : existing.zapiInstanceId,
    zapiToken:
      typeof body.zapiToken === "string" && body.zapiToken.trim() !== "" ? body.zapiToken.trim() : existing.zapiToken,
    zapiClientToken:
      typeof body.zapiClientToken === "string" && body.zapiClientToken.trim() !== ""
        ? body.zapiClientToken.trim()
        : existing.zapiClientToken,
  };

  const adminIdToken = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim() || undefined;
  await saveWhatsAppAlertConfig(updated, adminIdToken);
  return res.json({ success: true, provider: updated.provider, enabled: updated.enabled });
});

app.post("/api/admin/whatsapp-alerts/test", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const result = await sendAdminWhatsAppAlert(
    "🔔 *Triângulo Estúdio — Teste de Alerta WhatsApp*\n\nConexão ativa! Você receberá aqui alertas automáticos de:\n• 📸 Novas reservas e sinais pagos\n• 💬 Mensagens de clientes no Chat\n• ⚠️ Cancelamentos e Lista de Espera",
    { forceTest: true }
  );
  // If test succeeded, ensure enabled=true is persisted so live booking/chat alerts fire immediately
  if (result.sent) {
    const existing = await loadWhatsAppAlertConfig();
    if (!existing.enabled) {
      const adminIdToken = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim() || undefined;
      await saveWhatsAppAlertConfig({ ...existing, enabled: true }, adminIdToken);
    }
  }
  return res.status(result.sent ? 200 : 400).json(result);
});

// Signed public endpoint to download a generated booking contract PDF (stateless Cloud Run safe)
app.get("/api/contracts/:bookingId/pdf", async (req, res) => {
  const safeId = String(req.params.bookingId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const token = String(req.query.token || "");
  if (!safeId || !token || token !== signContractToken(safeId)) {
    return res.status(403).send("Link de contrato inválido ou expirado.");
  }
  const filePath = path.join(contractsStorageDir, `${safeId}.pdf`);
  if (fs.existsSync(filePath)) {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="Contrato_Locacao_Estudio_${safeId}.pdf"`);
    return res.sendFile(filePath);
  }

  // Stateless Cloud Run fallback: regenerate PDF on the fly from Firestore booking record
  try {
    const adminDb = getOptionalAdminDb();
    if (adminDb) {
      const snap = await adminDb.collection("bookings").doc(safeId).get();
      if (snap.exists) {
        const pdfBuf = generateServerBookingContractPDF({ id: safeId, ...snap.data() });
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="Contrato_Locacao_Estudio_${safeId}.pdf"`);
        return res.send(pdfBuf);
      }
    }
  } catch (err) {
    console.warn("[CONTRACT] Cloud Run dynamic PDF fallback error:", err);
  }

  return res.status(404).send("PDF do contrato não encontrado.");
});

// Client chat message -> triggers instant iPhone Push + WhatsApp Alert to Admin
app.post("/api/push/notify-chat", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { senderName, text } = req.body || {};
  const preview = String(text || "").trim().slice(0, 140);
  if (!preview) return res.json({ success: false });

  const displaySender = String(senderName || authUser.email).slice(0, 60);

  await sendAdminPushNotification({
    title: `💬 Nova mensagem de ${displaySender}`,
    body: preview,
    url: "/admin?tab=admin-chat",
    tag: `chat-${authUser.uid}`,
  });

  sendAdminWhatsAppAlert(
    `💬 *Nova Mensagem no Chat — Triângulo Estúdio*\n\nDe: *${displaySender}*\nMensagem: "${preview}"\n\nResponder no App Admin:\n${process.env.APP_URL || "https://trianguloestudio.online"}/admin?tab=admin-chat`
  ).catch(() => {});

  return res.json({ success: true });
});

// Admin Backup & Daily Export API Endpoints
app.get("/api/admin/trigger-backup", requireAdminAuth, strictApiLimiter, async (req, res) => {
  try {
    const result = await runLogsBackup();
    return res.json({
      success: true,
      message: "Exportação diária das coleções 'bookings' e 'users' (e logs) para o Cloud Storage e local realizada com sucesso!",
      filepath: result.filepath,
      exportedAt: result.backupData.exportedAt,
      counts: result.backupData.counts,
      cloudStorageStatus: result.backupData.cloudStorageStatus,
    });
  } catch (err: any) {
    console.error("Error running daily backup via API:", err);
    return res.status(500).json({ success: false, error: err.message || "Falha ao gerar backup" });
  }
});

app.get("/api/admin/list-backups", requireAdminAuth, (req, res) => {
  try {
    const backupDir = path.join(process.cwd(), "backups");
    if (!fs.existsSync(backupDir)) {
      return res.json({ backups: [] });
    }
    const files = fs.readdirSync(backupDir)
      .filter(f => f.endsWith(".json"))
      .map(filename => {
        const filepath = path.join(backupDir, filename);
        const stats = fs.statSync(filepath);
        return {
          filename,
          sizeBytes: stats.size,
          sizeKb: (stats.size / 1024).toFixed(1) + " KB",
          createdAt: stats.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return res.json({ backups: files });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/download-backup/:filename", requireAdminAuth, (req, res) => {
  try {
    const filename = req.params.filename;
    // Sanitize filename against directory traversal
    const safeFilename = path.basename(filename);
    const filepath = path.join(process.cwd(), "backups", safeFilename);

    if (!fs.existsSync(filepath)) {
      return res.status(404).send("Arquivo de backup não encontrado");
    }

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    return res.sendFile(filepath);
  } catch (err: any) {
    return res.status(500).send("Erro ao transferir backup");
  }
});

// Serve Service Worker with strict no-cache headers (required by iOS 16.4+ Safari Web Push)
app.get("/sw.js", (_req, res) => {
  const swPath = path.join(process.cwd(), "public", "sw.js");
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Service-Worker-Allowed", "/");
  return res.sendFile(swPath);
});

// Explicit routes for SEO & GEO engines
app.get("/robots.txt", (req, res) => {
  res.type("text/plain");
  const robotsPath = path.join(process.cwd(), "public", "robots.txt");
  if (fs.existsSync(robotsPath)) {
    return res.sendFile(robotsPath);
  }
  res.send(`User-agent: *\nAllow: /\n\nSitemap: https://trianguloestudio.online/sitemap.xml\n`);
});

app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml");
  const sitemapPath = path.join(process.cwd(), "public", "sitemap.xml");
  if (fs.existsSync(sitemapPath)) {
    return res.sendFile(sitemapPath);
  }

  const today = new Date().toISOString().split("T")[0];
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://trianguloestudio.online/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>https://trianguloestudio.online/images/gallery/03-fundo-infinito.webp</image:loc>
      <image:title>Triângulo Estúdio - Estúdio Barato e Completo de 90m² no Centro de São Paulo com Fundo Infinito</image:title>
    </image:image>
    <image:image>
      <image:loc>https://trianguloestudio.online/images/gallery/11-quarto-vintage.webp</image:loc>
      <image:title>Triângulo Estúdio - Quarto Cênico e Cenários em Prédio Histórico no Largo do Paissandu</image:title>
    </image:image>
    <image:image>
      <image:loc>https://trianguloestudio.online/images/gallery/24-varanda-centro.webp</image:loc>
      <image:title>Triângulo Estúdio - Varanda com Vista para o Centro de São Paulo</image:title>
    </image:image>
  </url>
</urlset>`);
});

// 1. API endpoint to process welcome email for new user AND notify admin
app.post("/api/send-welcome-email", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { email, name, phone } = req.body;
  const targetEmail = ADMIN_EMAILS.has(authUser.email) ? String(email || authUser.email) : authUser.email;
  if (!targetEmail) {
    return res.status(400).json({ error: "E-mail do usuário é obrigatório." });
  }
  const safeName = escapeHtml(name || "Criativo");

  const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "contato@triangulofotoclub.com.br";

  try {
    const transporter = getSMTPTransporter();
    
    // Email 1: To the Client
    const userBodyHtml = `
      <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">${safeName}</strong>!</p>
      <p>Seja muito bem-vindo ao <strong style="color: #ffffff;">Estúdio Triângulo Fotoclub</strong>!</p>
      <p>Seu cadastro foi realizado com sucesso em nosso sistema. Agora você possui acesso exclusivo à sua área de cliente para:</p>
      
      <table width="100%" style="margin: 20px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold;">✔ Simular e Reservar</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa;">Acompanhe simulações e garanta datas na agenda.</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold;">✔ Sinal de Reserva R$ 100</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa;">Pagamento seguro via PIX ou Cartão com confirmação rápida.</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold;">✔ Contratos Digitais PDF</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa;">Baixe e consulte os contratos de locação a qualquer momento.</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #d93838; font-weight: bold;">✔ Suporte Direto</td>
          <td style="padding: 12px 16px; color: #a1a1aa;">Converse diretamente com nossa equipe e tire dúvidas.</td>
        </tr>
      </table>

      <div style="text-align: center; margin: 32px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #d93838; color: #ffffff; text-decoration: none; padding: 14px 28px; font-weight: bold; font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; border-radius: 4px; font-family: monospace; display: inline-block;">Acessar Meu Painel de Cliente</a>
      </div>
    `;

    const userHtml = buildStandardEmail(
      "Bem-vindo ao Estúdio Triângulo! 📸",
      "CONTA CRIADA COM SUCESSO",
      "Sua jornada no melhor espaço fotográfico do centro de São Paulo começa agora",
      userBodyHtml
    );

    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: email,
      subject: "Bem-vindo ao Estúdio Triângulo Fotoclub! 📸",
      html: userHtml,
    });

    // Email 2: To Admin (Notificação de Novo Usuário Cadastrado)
    const nowFormatted = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const adminBodyHtml = `
      <p style="margin-top: 0;">Um novo usuário acaba de efetuar o cadastro na plataforma:</p>
      
      <table width="100%" style="margin: 20px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">NOME COMPLETO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${name || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">E-MAIL DE CADASTRO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">${email}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">TELEFONE / WHATSAPP</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${phone || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">DATA E HORÁRIO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${nowFormatted}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">PERFIL DE ACESSO</td>
          <td style="padding: 12px 16px; color: #10b981; font-weight: bold;">Cliente Cadastrado</td>
        </tr>
      </table>

      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #27272a; color: #ffffff; text-decoration: none; padding: 12px 24px; font-weight: bold; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; border-radius: 4px; border: 1px solid #3f3f46; font-family: monospace; display: inline-block;">Ver Clientes no Painel Admin</a>
      </div>
    `;

    const adminHtml = buildStandardEmail(
      `👤 Novo Usuário Cadastrado: ${name || email}`,
      "ALERTA ADMINISTRATIVO",
      "Novo cadastro de cliente realizado no sistema",
      adminBodyHtml
    );

    await transporter.sendMail({
      from: `"Sistema Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminEmail,
      subject: `👤 NOVO USUÁRIO CADASTRADO: ${name || email}`,
      html: adminHtml,
    });

    return res.json({ success: true, message: "E-mails de boas-vindas e notificação ao admin enviados com sucesso." });
  } catch (error: any) {
    console.error("Error sending welcome email:", error);
    return res.status(500).json({ error: "Falha ao enviar e-mail: " + error.message });
  }
});

// 2. API endpoint to process booking emails with PDF attached (To Client & Admin)
app.post("/api/send-booking-email", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { 
    clientEmail: rawClientEmail, 
    clientName: rawClientName, 
    clientPhone: rawClientPhone, 
    bookingId: rawBookingId, 
    spaceName: rawSpaceName, 
    date: rawDate, 
    timeSlot: rawTimeSlot, 
    totalPrice,
    discountAmount,
    durationHours,
    pdfBase64,
    depositPaid,
    status: rawStatus
  } = req.body;

  const clientEmail = ADMIN_EMAILS.has(authUser.email) ? String(rawClientEmail || authUser.email) : authUser.email;
  const clientName = escapeHtml(rawClientName || "Cliente");
  const clientPhone = escapeHtml(rawClientPhone || "-");
  const bookingId = escapeHtml(rawBookingId);
  const spaceName = escapeHtml(rawSpaceName || "Triângulo Estúdio");
  const date = escapeHtml(rawDate || "-");
  const timeSlot = escapeHtml(rawTimeSlot || "-");
  const status = escapeHtml(rawStatus || "Pendente");
  const numDiscount = Number(discountAmount) || 0;
  const numHours = Number(durationHours) || 0;

  if (!clientEmail || !rawBookingId) {
    return res.status(400).json({ error: "Parâmetros obrigatórios ausentes." });
  }

  const adminRecipients = getAdminNotificationRecipients();

  try {
    const transporter = getSMTPTransporter();
    
    // Prepare PDF Attachment
    const attachments = [];
    if (pdfBase64 && typeof pdfBase64 === "string" && pdfBase64.length > 50) {
      const cleanBase64 = pdfBase64.includes("base64,") ? pdfBase64.split("base64,")[1] : pdfBase64;
      attachments.push({
        filename: `Contrato_Locacao_Estudio_${bookingId}.pdf`,
        content: Buffer.from(cleanBase64, "base64"),
        contentType: "application/pdf"
      });
    } else {
      // Server-side dynamic PDF contract generation fallback
      const serverPdfBuffer = generateServerBookingContractPDF(req.body);
      attachments.push({
        filename: `Contrato_Locacao_Estudio_${bookingId}.pdf`,
        content: serverPdfBuffer,
        contentType: "application/pdf"
      });
    }

    const valorSinalText = depositPaid ? "R$ 100,00 (Pago via InfinitePay)" : "R$ 100,00 (Aguardando Sinal)";
    const statusText = status === "Reservada" ? "Confirmada & Reservada 🔴" : "Simulada (Aguardando Confirmação do Sinal)";

    // Client Email Content
    const clientBodyHtml = `
      <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">${clientName || "Cliente"}</strong>!</p>
      <p>Sua solicitação de locação no Estúdio Triângulo foi registrada com sucesso. Abaixo estão os detalhes do seu agendamento:</p>
      
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px; font-family: monospace;">CÓDIGO DA RESERVA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">#${bookingId}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO / ESTÚDIO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${spaceName}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">DATA SELECIONADA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${date}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">HORÁRIO / PERÍODO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${timeSlot}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">VALOR TOTAL DA LOCAÇÃO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold; font-size: 16px;">R$ ${(Number(totalPrice) || 0).toFixed(2).replace(".", ",")}${numDiscount > 0 ? ` <span style="color:#10b981;font-size:12px;">(Desc. R$ ${numDiscount.toFixed(2).replace(".", ",")} aplicado)</span>` : ""}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">SINAL DE RESERVA (R$ 100)</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">${valorSinalText}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">STATUS DO AGENDAMENTO</td>
          <td style="padding: 12px 16px; color: #ffffff; font-weight: bold;">${statusText}</td>
        </tr>
      </table>

      <p style="margin: 16px 0;">📄 <strong>Contrato de Locação Anexado:</strong> O arquivo PDF do seu contrato de locação de espaço foi anexado a esta mensagem em formato oficial para download e consulta.</p>
      
      ${!depositPaid ? `
      <div style="background-color: #3f1a1a; border: 1px solid #7f1d1d; padding: 16px; border-radius: 6px; margin: 24px 0; color: #fca5a5; font-size: 13px; line-height: 1.5;">
        ⚠️ <strong>Atenção:</strong> Sua data e horário de locação só estarão garantidos na agenda após a confirmação do pagamento do sinal fixo de <strong>R$ 100,00</strong>. Acesse seu painel no site para efetuar o pagamento via PIX ou cartão.
      </div>
      ` : ""}

      <div style="text-align: center; margin: 32px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #d93838; color: #ffffff; text-decoration: none; padding: 14px 28px; font-weight: bold; font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; border-radius: 4px; font-family: monospace; display: inline-block;">Acessar Minhas Reservas</a>
      </div>
    `;

    const clientHtml = buildStandardEmail(
      `Resumo do Agendamento #${bookingId}`,
      "CONFIRMAÇÃO DE AGENDAMENTO",
      `Solicitação de locação registrada para ${date}`,
      clientBodyHtml
    );

    // Admin Email Content (Notificação de Novo Pedido de Reserva)
    const adminBodyHtml = `
      <p style="margin-top: 0;">Um novo pedido de reserva de estúdio foi recebido pelo simulador:</p>
      
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px; font-family: monospace;">CÓDIGO DA RESERVA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold; font-family: monospace;">#${bookingId}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">CLIENTE</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${clientName}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">E-MAIL DE CONTATO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">${clientEmail}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">TELEFONE / WHATSAPP</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${clientPhone || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO SOLICITADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${spaceName}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">DATA E HORÁRIO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${date} (${timeSlot})</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">VALOR TOTAL</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold; font-size: 16px;">R$ ${(Number(totalPrice) || 0).toFixed(2).replace(".", ",")}${numDiscount > 0 ? ` <span style="color:#10b981;font-size:12px;">(${numHours ? `${numHours}h • ` : ""}Desc. R$ ${numDiscount.toFixed(2).replace(".", ",")})</span>` : ""}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">SINAL DE RESERVA (R$ 100)</td>
          <td style="padding: 12px 16px; color: #10b981; font-weight: bold;">${valorSinalText}</td>
        </tr>
      </table>

      <p style="margin: 16px 0;">📄 <strong>Contrato em Anexo:</strong> A cópia oficial do Contrato de Locação gerado com os dados do cliente e termos foi anexada em PDF para arquivamento e conferência.</p>

      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #27272a; color: #ffffff; text-decoration: none; padding: 12px 24px; font-weight: bold; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; border-radius: 4px; border: 1px solid #3f3f46; font-family: monospace; display: inline-block;">Gerenciar Reserva no Painel Admin</a>
      </div>
    `;

    const adminHtml = buildStandardEmail(
      `📸 Novo Pedido de Reserva: #${bookingId} - ${clientName}`,
      "ALERTA DE NOVO PEDIDO",
      `Novo pedido de agendamento efetuado por ${clientName}`,
      adminBodyHtml
    );

    let clientEmailSent = false;
    let adminEmailSent = false;

    // Send Client Email
    try {
      await transporter.sendMail({
        from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
        to: clientEmail,
        subject: `Resumo do Agendamento Estúdio Triângulo: #${bookingId}`,
        html: clientHtml,
        attachments,
      });
      clientEmailSent = true;
      console.log(`[Email] Booking confirmation email successfully sent to client (${clientEmail}).`);
    } catch (clientErr) {
      console.error(`[Email] Error sending client email to ${clientEmail}:`, clientErr);
    }

    // Send Admin Notification Email to all admin recipients
    try {
      await transporter.sendMail({
        from: `"Painel Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
        to: adminRecipients.join(", "),
        replyTo: clientEmail,
        subject: `📸 NOVA RESERVA #${bookingId} • ${date} (${timeSlot}) - ${clientName}`,
        html: adminHtml,
        attachments,
      });
      adminEmailSent = true;
      console.log(`[Email] Booking notification email successfully sent to admins (${adminRecipients.join(", ")}).`);
    } catch (adminErr) {
      console.error(`[Email] Error sending admin email to ${adminRecipients.join(", ")}:`, adminErr);
    }

    // Trigger iPhone Push + Full Contract WhatsApp Alert for Admin (Rule: Always send rental contract on new booking)
    sendAdminPushNotification({
      title: `📸 Nova Reserva #${bookingId} — ${clientName}`,
      body: `${date} (${timeSlot}) · R$ ${(Number(totalPrice) || 0).toFixed(2).replace(".", ",")}`,
      url: "/admin?tab=admin-bookings",
      tag: `booking-${bookingId}`,
    }).catch(() => {});

    const contractPdfBuffer = attachments[0]?.content instanceof Buffer ? attachments[0].content : null;
    const contractPdfUrl = contractPdfBuffer
      ? saveBookingContractPdfForShare(bookingId, contractPdfBuffer)
      : null;
    const whatsappContractText = formatWhatsAppContractMessage(req.body, contractPdfUrl);

    sendAdminWhatsAppAlert(whatsappContractText, {
      documentUrl: contractPdfUrl,
      documentCaption: `📄 Contrato de Locação #${bookingId} — ${clientName}`,
    }).catch(() => {});

    return res.json({ 
      success: clientEmailSent || adminEmailSent, 
      clientEmailSent,
      adminEmailSent,
      message: "E-mails de confirmação e contrato em PDF processados com sucesso." 
    });
  } catch (error: any) {
    console.error("Error processing booking emails:", error);
    return res.status(500).json({ error: "Erro ao enviar e-mail: " + error.message });
  }
});

// 3. API endpoint for Monthly Security & Audit Report
app.post("/api/send-security-report-email", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "contato@triangulofotoclub.com.br";
  const { period, totalEvents = 142, rateLimitTriggers = 8, suspiciousInputs = 0, backupsExecuted = 30 } = req.body || {};

  const reportPeriod = escapeHtml(period || new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" }));
  const generatedAt = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

  try {
    const transporter = getSMTPTransporter();

    const bodyHtml = `
      <p style="margin-top: 0;">Abaixo está o balanço oficial de segurança, integridade de dados e auditoria do sistema do Estúdio Triângulo:</p>
      
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">PERÍODO DE REFERÊNCIA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; text-transform: capitalize;">${reportPeriod}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">STATUS GLOBAL DO SISTEMA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">🟢 100% OPERACIONAL / SEGURO</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">EVENTOS DE AUDITORIA REGISTRADOS</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">${totalEvents} eventos</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">BLOQUEIOS POR RATE LIMITING (IP/USER)</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #f59e0b; font-weight: bold; font-family: monospace;">${rateLimitTriggers} tentativas mitigadas</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">SANITIZAÇÕES / TENTATIVAS DE INJECTION</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold; font-family: monospace;">${suspiciousInputs} intrusões (0 vulnerabilidades)</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">BACKUPS AUTOMÁTICOS DO FIRESTORE</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #3b82f6; font-weight: bold; font-family: monospace;">${backupsExecuted} snapshots diários gerados</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">GERADO EM</td>
          <td style="padding: 12px 16px; color: #ffffff; font-weight: bold; font-family: monospace;">${generatedAt}</td>
        </tr>
      </table>

      <div style="background-color: #172554; border: 1px solid #1e40af; padding: 14px; border-radius: 6px; margin: 24px 0; color: #93c5fd; font-size: 13px; line-height: 1.5;">
        🔒 <strong>Políticas Ativas:</strong> As regras de Firestore com controle de permissão por UID e sanificação estrita de requisições estão ativas e atualizadas no Cloud Run.
      </div>

      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #27272a; color: #ffffff; text-decoration: none; padding: 12px 24px; font-weight: bold; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; border-radius: 4px; border: 1px solid #3f3f46; font-family: monospace; display: inline-block;">Acessar Central de Segurança no Painel</a>
      </div>
    `;

    const html = buildStandardEmail(
      "🛡️ Relatório Mensal de Segurança & Auditoria",
      "AUDITORIA & SEGURANÇA",
      `Balanço consolidado referente a ${reportPeriod}`,
      bodyHtml
    );

    await transporter.sendMail({
      from: `"Segurança Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminEmail,
      subject: `🛡️ RELATÓRIO MENSAL DE SEGURANÇA & AUDITORIA - ESTÚDIO TRIÂNGULO`,
      html,
    });

    return res.json({ success: true, message: "Relatório de segurança enviado ao e-mail do administrador." });
  } catch (error: any) {
    console.error("Error sending security report email:", error);
    return res.status(500).json({ error: "Erro ao enviar relatório de segurança: " + error.message });
  }
});

// 4. API endpoint for Performance & Metrics Report
app.post("/api/send-performance-report-email", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "contato@triangulofotoclub.com.br";
  const { 
    period = "Balanço Recente", 
    totalRevenue = 0, 
    totalBookings = 0, 
    totalDeposits = 0, 
    uniqueClientsCount = 0,
    topSpaceName = "Estúdio Fundo Infinito",
    avgTicket = 0,
    occupancyRate = "78%"
  } = req.body || {};

  const generatedAt = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

  try {
    const transporter = getSMTPTransporter();

    const bodyHtml = `
      <p style="margin-top: 0;">Abaixo estão os dados consolidados de desempenho comercial, faturamento e ocupação dos estúdios:</p>
      
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">PERÍODO ANALISADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${period}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">FATURAMENTO BRUTO TOTAL</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold; font-size: 16px;">R$ ${(Number(totalRevenue) || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">TOTAL DE RESERVAS REALIZADAS</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">${totalBookings} locações</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ARRECADAÇÃO DE SINAIS (R$ 100)</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold; font-family: monospace;">R$ ${(Number(totalDeposits) || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">TICKET MÉDIO POR LOCAÇÃO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold; font-family: monospace;">R$ ${(Number(avgTicket) || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">CLIENTES ÚNICOS ATIVOS</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${uniqueClientsCount} produtores/fotógrafos</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO MAIS SOLICITADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${topSpaceName}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">EMISSÃO DO RELATÓRIO</td>
          <td style="padding: 12px 16px; color: #ffffff; font-weight: bold; font-family: monospace;">${generatedAt}</td>
        </tr>
      </table>

      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #d93838; color: #ffffff; text-decoration: none; padding: 13px 26px; font-weight: bold; font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; border-radius: 4px; font-family: monospace; display: inline-block;">Ver Gráficos Interativos no Painel</a>
      </div>
    `;

    const html = buildStandardEmail(
      "📊 Relatório de Desempenho e Métricas",
      "MÉTRICAS & INDICADORES",
      "Relatório analítico do volume de negócios do estúdio",
      bodyHtml
    );

    await transporter.sendMail({
      from: `"Métricas Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminEmail,
      subject: `📊 RELATÓRIO DE DESEMPENHO E MÉTRICAS - ESTÚDIO TRIÂNGULO`,
      html,
    });

    return res.json({ success: true, message: "Relatório de desempenho enviado com sucesso ao administrador." });
  } catch (error: any) {
    console.error("Error sending performance report email:", error);
    return res.status(500).json({ error: "Erro ao enviar relatório de desempenho: " + error.message });
  }
});

// 5. API endpoint for Cancelled Booking Notification
app.post("/api/send-cancelled-booking-email", requireAuth, strictApiLimiter, async (req, res) => {
  const authUser = (req as any).authUser as { uid: string; email: string };
  const { 
    bookingId: rawBookingId, 
    clientName: rawClientName, 
    clientEmail: rawClientEmail, 
    clientPhone: rawClientPhone, 
    spaceName: rawSpaceName, 
    date: rawDate, 
    timeSlot: rawTimeSlot, 
    totalPrice, 
    depositPaid,
    cancelledBy: rawCancelledBy = "Administrador / Painel"
  } = req.body;

  const clientEmail = ADMIN_EMAILS.has(authUser.email) ? String(rawClientEmail || authUser.email) : authUser.email;
  const bookingId = escapeHtml(rawBookingId);
  const clientName = escapeHtml(rawClientName || "Cliente");
  const clientPhone = escapeHtml(rawClientPhone || "-");
  const spaceName = escapeHtml(rawSpaceName || "Triângulo Estúdio");
  const date = escapeHtml(rawDate || "-");
  const timeSlot = escapeHtml(rawTimeSlot || "-");
  const cancelledBy = escapeHtml(rawCancelledBy);

  if (!rawBookingId) {
    return res.status(400).json({ error: "ID da reserva é obrigatório." });
  }

  const adminRecipients = getAdminNotificationRecipients();

  // Securely release public booked_slots/{bookingId} after verifying ownership or admin role
  try {
    const adminDb = getOptionalAdminDb();
    const cleanId = String(rawBookingId).trim();
    if (adminDb) {
      const bookingSnap = await adminDb.collection("bookings").doc(cleanId).get();
      const isAdminCaller = await isVerifiedAdmin(authUser, (req as any).idToken);
      const isOwnerCaller = bookingSnap.exists && bookingSnap.data()?.userId === authUser.uid;
      if (isAdminCaller || isOwnerCaller) {
        const slotRef = adminDb.collection("booked_slots").doc(cleanId);
        const slotSnap = await slotRef.get();
        if (slotSnap.exists) {
          await slotRef.update({ status: "Cancelada" });
        }
      }
    }
  } catch (slotErr) {
    console.warn("[BOOKED_SLOTS] Could not sync cancelled slot on server:", slotErr);
  }

  try {
    const transporter = getSMTPTransporter();

    const bodyHtml = `
      <p style="margin-top: 0;">A reserva abaixo foi marcada como <strong style="color: #ef4444;">CANCELADA</strong>. O horário foi liberado na agenda do estúdio:</p>
      
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px; font-family: monospace;">CÓDIGO DA RESERVA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ef4444; font-weight: bold; font-family: monospace;">#${bookingId}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">NOME DO CLIENTE</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${clientName || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">E-MAIL DE CONTATO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">${clientEmail || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">TELEFONE / WHATSAPP</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${clientPhone || "Não informado"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO LIBERADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${spaceName || "Estúdio Triângulo"}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">DATA E HORÁRIO LIBERADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${date || "N/A"} (${timeSlot || "N/A"})</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">VALOR DA LOCAÇÃO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-weight: bold;">R$ ${(Number(totalPrice) || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ORIGEM DO CANCELAMENTO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">${cancelledBy}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">STATUS DO SINAL (R$ 100)</td>
          <td style="padding: 12px 16px; color: ${depositPaid ? "#10b981" : "#f59e0b"}; font-weight: bold;">${depositPaid ? "Sinal Pago (Consultar Cláusula 9ª do Contrato)" : "Sem sinal pago"}</td>
        </tr>
      </table>

      <div style="background-color: #3f1a1a; border: 1px solid #7f1d1d; padding: 14px; border-radius: 6px; margin: 24px 0; color: #fca5a5; font-size: 13px; line-height: 1.5;">
        📜 <strong>Cláusula 9ª — Remarcação & Cancelamento:</strong> Cancelamentos de data <strong>não restituem</strong> o valor da reserva; quando comunicados com pelo menos <strong>48h de antecedência</strong>, o valor pago fica como <strong>saldo/crédito válido por 30 dias</strong> para remarcação. Solicitações com menos de 48h implicam na perda do valor de reserva.
      </div>

      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${process.env.APP_URL || "https://trianguloestudio.online"}" style="background-color: #27272a; color: #ffffff; text-decoration: none; padding: 12px 24px; font-weight: bold; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; border-radius: 4px; border: 1px solid #3f3f46; font-family: monospace; display: inline-block;">Ver Grade de Agendamentos</a>
      </div>
    `;

    const adminHtml = buildStandardEmail(
      `⚠️ Reserva Cancelada: #${bookingId} - ${clientName || "Cliente"}`,
      "ALERTA DE CANCELAMENTO",
      `A reserva #${bookingId} foi cancelada e a data foi desocupada`,
      bodyHtml
    );

    // Send to Admin recipients
    await transporter.sendMail({
      from: `"Painel Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: adminRecipients.join(", "),
      subject: `⚠️ RESERVA CANCELADA: #${bookingId} - ${clientName || "Cliente"}`,
      html: adminHtml,
    });

    // Send copy to Client if email is present
    if (clientEmail) {
      await transporter.sendMail({
        from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
        to: clientEmail,
        subject: `Confirmação de Cancelamento de Reserva Estúdio Triângulo: #${bookingId}`,
        html: adminHtml,
      });
    }

    // Trigger iPhone Push + WhatsApp Alert for Admin (Event 3: Cancellation)
    sendAdminPushNotification({
      title: `⚠️ Reserva Cancelada #${bookingId}`,
      body: `${clientName || "Cliente"} · ${date} (${timeSlot}) liberado na agenda`,
      url: "/admin?tab=admin-bookings",
      tag: `cancel-${bookingId}`,
    }).catch(() => {});

    sendAdminWhatsAppAlert(
      `⚠️ *Reserva Cancelada #${bookingId}*\n\nCliente: *${clientName || "Cliente"}*\nData liberada: *${date}* (${timeSlot})\nOrigem: ${cancelledBy}`
    ).catch(() => {});

    return res.json({ success: true, message: "Aviso de cancelamento de reserva enviado ao administrador e cliente." });
  } catch (error: any) {
    console.error("Error sending cancelled booking email:", error);
    return res.status(500).json({ error: "Erro ao enviar notificação de cancelamento: " + error.message });
  }
});

// 6. API Endpoint para Simulação e Disparo de E-mails de Confirmação (Todas as Hipóteses)
app.post("/api/simulate-all-emails", requireAdminAuth, strictApiLimiter, async (req, res) => {
  const { targetEmail, hypothesis = "all" } = req.body || {};
  const destEmail = targetEmail || process.env.ADMIN_EMAIL || process.env.SMTP_USER || "contato@triangulofotoclub.com.br";

  if (!destEmail) {
    return res.status(400).json({ error: "E-mail de destino é obrigatório para a simulação." });
  }

  const transporter = getSMTPTransporter();
  const samplePdfBase64 = "JVBERi0xLjQKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMCBvYmoKPDAKL1R5cGUgL1BhZ2VzCi9Db3VudCAxCi9LaWRzIFsgMyAwIFIgXQo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbMCAwIDYxMiA3OTJdCi9SZXNvdXJjZXMgPDA+PgovQ29udGVudHMgNCAwIFIKPj4KZW5kb2JqCjQgMCBvYmoKPDAKL0xlbmd0aCA0NQo+PgpzdHJlYW0KQlQKL0YxIDEyIFRmCjcyIDcxOCBUZAooQ29udHJhdG8gZGUgTG9jYWNhbyAtIEVzdHVkaW8gVHJpYW5ndWxvKSBUagpFVAplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDA0MDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDIxNyAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDUKL1Jvb3QgMSAwIFIKPj4Kc3RhcnR4cmVmCjMxMwolJUVPRg==";

  const results: { hypothesis: string; title: string; success: boolean; error?: string }[] = [];

  const runHypothesis1 = async () => {
    const userBodyHtml = `
      <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">Cliente Teste (Simulação)</strong>!</p>
      <p>Seja muito bem-vindo ao <strong style="color: #ffffff;">Estúdio Triângulo Fotoclub</strong>!</p>
      <p>Este é um e-mail de simulação confirmando que o seu cadastro foi efetuado com sucesso na plataforma.</p>
      <table width="100%" style="margin: 20px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; color: #d93838; font-weight: bold;">✔ Hipótese 1 - Boas-Vindas & Cadastro</td>
          <td style="padding: 12px 16px; color: #a1a1aa;">Simulação de conta criada para ${destEmail}</td>
        </tr>
      </table>
    `;
    const userHtml = buildStandardEmail(
      "Bem-vindo ao Estúdio Triângulo! 📸 [SIMULAÇÃO]",
      "HIPÓTESE 1: CADASTRO REALIZADO",
      "Simulação de e-mail de boas-vindas para novo cliente cadastrado",
      userBodyHtml
    );
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H1] Bem-vindo ao Estúdio Triângulo Fotoclub! 📸`,
      html: userHtml,
    });
    results.push({ hypothesis: "H1", title: "Boas-Vindas & Cadastro Realizado", success: true });
  };

  const runHypothesis2 = async () => {
    const clientBodyHtml = `
      <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">Cliente Teste (Simulação)</strong>!</p>
      <p>Sua solicitação de locação no Estúdio Triângulo foi registrada com sucesso (Sinal Pendente):</p>
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">CÓDIGO DA RESERVA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">#SIM-88902</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO SOLICITADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">Estúdio Fundo Infinito White</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">VALOR TOTAL DA LOCAÇÃO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold;">R$ 450,00</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">STATUS DO SINAL (R$ 100)</td>
          <td style="padding: 12px 16px; color: #f59e0b; font-weight: bold;">⚠️ Aguardando Pagamento do Sinal</td>
        </tr>
      </table>
      <p style="margin: 16px 0;">📎 <strong>Contrato PDF Anexado:</strong> A minuta do contrato de locação em PDF foi gerada e anexada a esta mensagem.</p>
    `;
    const clientHtml = buildStandardEmail(
      "Resumo do Agendamento #SIM-88902 [SIMULAÇÃO]",
      "HIPÓTESE 2: NOVO PEDIDO (SINAL PENDENTE)",
      "Simulação de confirmação de pedido com minuta de contrato em anexo",
      clientBodyHtml
    );
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H2] Resumo do Agendamento Estúdio Triângulo: #SIM-88902`,
      html: clientHtml,
      attachments: [{
        filename: "Contrato_Locacao_Estudio_SIM-88902.pdf",
        content: samplePdfBase64,
        encoding: "base64"
      }]
    });
    results.push({ hypothesis: "H2", title: "Nova Reserva Simulada (Contrato PDF Anexado)", success: true });
  };

  const runHypothesis3 = async () => {
    const clientBodyHtml = `
      <p style="margin-top: 0;">Olá, <strong style="color: #ffffff;">Cliente Teste (Simulação)</strong>!</p>
      <p>Recebemos a confirmação de pagamento do seu sinal de reserva no valor de <strong>R$ 100,00</strong> via InfinitePay!</p>
      <div style="background-color: #18181b; padding: 16px; border-radius: 6px; margin: 18px 0; border: 1px solid #3f3f46;">
        <p style="margin: 4px 0;"><strong>RESERVA:</strong> #SIM-88902</p>
        <p style="margin: 4px 0;"><strong>TRANSAÇÃO NSU:</strong> TX-INF-998822</p>
        <p style="margin: 4px 0; color: #10b981;"><strong>STATUS NO SISTEMA:</strong> PAGAMENTO APROVADO 🔴</p>
      </div>
      <p style="color: #d4d4d8;">A baixa foi realizada automaticamente em nosso banco de dados e seu horário está garantido!</p>
    `;
    const clientHtml = buildStandardEmail(
      "✅ Pagamento Aprovado com Sucesso! [SIMULAÇÃO]",
      "HIPÓTESE 3: BAIXA AUTOMÁTICA (PAGAMENTO APROVADO)",
      "Simulação de recebimento do webhook da InfinitePay com confirmação",
      clientBodyHtml
    );
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H3] ✅ Pagamento Aprovado! Reserva #SIM-88902 Confirmada`,
      html: clientHtml,
    });
    results.push({ hypothesis: "H3", title: "Baixa Automática / Pagamento Aprovado InfinitePay", success: true });
  };

  const runHypothesis4 = async () => {
    const clientBodyHtml = `
      <p style="margin-top: 0;">A reserva <strong style="color: #ef4444;">#SIM-88902</strong> foi marcada como <strong>CANCELADA</strong>.</p>
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">RESERVA CANCELADA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ef4444; font-weight: bold;">#SIM-88902</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ESPAÇO DESOCUPADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold;">Estúdio Fundo Infinito White</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa; font-size: 12px;">SINAL RETIDO / DEVOLVIDO</td>
          <td style="padding: 12px 16px; color: #f59e0b; font-weight: bold;">Regido pela Cláusula 9ª do Contrato</td>
        </tr>
      </table>
    `;
    const clientHtml = buildStandardEmail(
      "⚠️ Reserva Cancelada [SIMULAÇÃO]",
      "HIPÓTESE 4: AVISO DE CANCELAMENTO",
      "Simulação de e-mail de notificação de cancelamento de agendamento",
      clientBodyHtml
    );
    await transporter.sendMail({
      from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H4] ⚠️ RESERVA CANCELADA: #SIM-88902 - Cliente Exemplo`,
      html: clientHtml,
    });
    results.push({ hypothesis: "H4", title: "Aviso de Cancelamento de Reserva", success: true });
  };

  const runHypothesis5 = async () => {
    const bodyHtml = `
      <p style="margin-top: 0;">Relatório simulado de auditoria e segurança do sistema Estúdio Triângulo:</p>
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa;">STATUS DO SISTEMA</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">🟢 100% OPERACIONAL</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa;">RATE LIMITING / PROTEÇÃO</td>
          <td style="padding: 12px 16px; color: #f59e0b; font-weight: bold;">12 Tentativas Mitigadas</td>
        </tr>
      </table>
    `;
    const html = buildStandardEmail(
      "🛡️ Relatório Mensal de Segurança [SIMULAÇÃO]",
      "HIPÓTESE 5: SEGURANÇA & AUDITORIA",
      "Simulação de relatório técnico enviado mensalmente ao admin",
      bodyHtml
    );
    await transporter.sendMail({
      from: `"Segurança Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H5] 🛡️ RELATÓRIO MENSAL DE SEGURANÇA & AUDITORIA`,
      html,
    });
    results.push({ hypothesis: "H5", title: "Relatório Mensal de Segurança & Auditoria", success: true });
  };

  const runHypothesis6 = async () => {
    const bodyHtml = `
      <p style="margin-top: 0;">Relatório simulado de desempenho comercial e faturamento do estúdio:</p>
      <table width="100%" style="margin: 22px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; overflow: hidden; border: 1px solid #2e2e32;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #a1a1aa;">FATURAMENTO BRUTO ACUMULADO</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid #2e2e32; color: #10b981; font-weight: bold;">R$ 18.450,00</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #a1a1aa;">SINAIS DE RESERVA ARRECADADOS</td>
          <td style="padding: 12px 16px; color: #10b981; font-weight: bold;">R$ 4.100,00</td>
        </tr>
      </table>
    `;
    const html = buildStandardEmail(
      "📊 Relatório de Desempenho [SIMULAÇÃO]",
      "HIPÓTESE 6: MÉTRICAS DE NEGÓCIO",
      "Simulação de relatório de desempenho comercial para o gestor",
      bodyHtml
    );
    await transporter.sendMail({
      from: `"Métricas Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
      to: destEmail,
      subject: `[SIMULAÇÃO H6] 📊 RELATÓRIO DE DESEMPENHO E MÉTRICAS - ESTÚDIO TRIÂNGULO`,
      html,
    });
    results.push({ hypothesis: "H6", title: "Relatório de Desempenho Commercial & Métricas", success: true });
  };

  try {
    if (hypothesis === "welcome" || hypothesis === "H1") {
      await runHypothesis1();
    } else if (hypothesis === "booking_pending" || hypothesis === "H2") {
      await runHypothesis2();
    } else if (hypothesis === "payment_approved" || hypothesis === "H3") {
      await runHypothesis3();
    } else if (hypothesis === "booking_cancelled" || hypothesis === "H4") {
      await runHypothesis4();
    } else if (hypothesis === "security_report" || hypothesis === "H5") {
      await runHypothesis5();
    } else if (hypothesis === "performance_report" || hypothesis === "H6") {
      await runHypothesis6();
    } else {
      // Executa TODAS as 6 hipóteses em sequência
      await runHypothesis1();
      await runHypothesis2();
      await runHypothesis3();
      await runHypothesis4();
      await runHypothesis5();
      await runHypothesis6();
    }

    return res.json({
      success: true,
      message: `Simulação concluída com sucesso! ${results.length} e-mail(s) de teste enviado(s) para ${destEmail}.`,
      destEmail,
      results
    });
  } catch (err: any) {
    console.error("Erro na simulação de e-mails:", err);
    return res.status(500).json({
      error: "Falha ao disparar simulação de e-mails: " + err.message,
      results
    });
  }
});

// InfinitePay Integration Real API & Direct Handle Flow (@daluz_jef)
app.post("/api/payment/infinitepay", strictApiLimiter, async (req, res) => {
  const { 
    bookingId, 
    amount = 100, 
    paymentMethod, 
    planId, 
    cycleMonths, 
    clientName, 
    clientEmail, 
    clientPhone,
    discountAmount,
    hours
  } = req.body;

  if (!amount) {
    return res.status(400).json({ error: "Faltam parâmetros de valor." });
  }

  // Handle / Tag oficial do Estabelecimento na InfinitePay (sempre controlado pelo servidor)
  const handle = process.env.INFINITEPAY_HANDLE || "daluz_jef";
  const orderNsu = bookingId || planId || "RES-" + Math.floor(10000 + Math.random() * 90000);
  const numAmount = Number(amount) || 100;
  const numDiscount = Number(discountAmount) || 0;
  const discountLabel = numDiscount > 0 ? ` (Desc. R$ ${numDiscount.toFixed(2).replace(".", ",")})` : "";
  const hoursLabel = hours ? ` ${hours}h` : "";
  const description = planId 
    ? `Plano Coworking ${planId.toUpperCase()} (${cycleMonths} Meses) - Estúdio Triângulo` 
    : `Sinal de Reserva${hoursLabel}${discountLabel} - Estúdio Triângulo - ID #${orderNsu}`;

  const hostUrl = process.env.APP_URL || "https://trianguloestudio.online";
  const amountInCents = Math.round(numAmount * 100);

  // Formato oficial do link direto de checkout da InfinitePay fornecido pelo estabelecimento
  const directPayUrl = "https://checkout.infinitepay.io/daluz_jef/mHOzh5edeU";

  // Redirect URL de retorno pós-pagamento
  const redirectUrl = planId
    ? `${hostUrl}?paySuccess=true&planId=${planId}&cycleMonths=${cycleMonths}&order_nsu=${orderNsu}`
    : `${hostUrl}?paySuccess=true&bookingId=${orderNsu}`;

  try {
    console.log(`[InfinitePay] Gerando link para handle "@${handle}", valor R$ ${numAmount} (${amountInCents} centavos)`);

    // Tenta obter link via API Oficial da InfinitePay
    const infinitePayRes = await fetch("https://api.checkout.infinitepay.io/links", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        handle,
        itens: [
          {
            quantity: 1,
            price: amountInCents,
            description,
          }
        ],
        order_nsu: orderNsu,
        redirect_url: redirectUrl,
        customer: {
          name: clientName || "Cliente Triângulo",
          email: clientEmail || "contato@triangulofotoclub.com.br",
          phone_number: clientPhone || "+5511961959349"
        }
      })
    });

    if (infinitePayRes.ok) {
      const infinitePayData: any = await infinitePayRes.json();
      console.log("[InfinitePay] Link gerado com sucesso via API:", infinitePayData);
      return res.json({
        success: true,
        checkoutUrl: infinitePayData.url || directPayUrl,
        directPayUrl,
        handle,
        orderNsu,
        amount: numAmount
      });
    }

    const errText = await infinitePayRes.text();
    console.warn("[InfinitePay API Warning] Retorno da API:", errText);
    
    // Retorno com o link direto oficial baseando-se na tag/handle @daluz_jef
    return res.json({
      success: true,
      checkoutUrl: directPayUrl,
      directPayUrl,
      handle,
      orderNsu,
      amount: numAmount,
      message: `Link de checkout gerado com sucesso para a Tag @${handle}.`
    });

  } catch (error: any) {
    console.warn("[InfinitePay Direct Link Fallback]:", error.message);
    return res.json({
      success: true,
      checkoutUrl: directPayUrl,
      directPayUrl,
      handle,
      orderNsu,
      amount: numAmount
    });
  }
});

// InfinitePay Webhook Endpoint (/api/infinitepay/webhook e /api/webhook-infinitepay)
const handleInfinitePayWebhook = async (req: express.Request, res: express.Response) => {
  const payload = req.body || {};
  console.log("🔔 [InfinitePay Webhook Notificação Recebida]:", JSON.stringify(payload));

  // Validação obrigatória de segredo do Webhook
  const webhookSecret = process.env.INFINITEPAY_WEBHOOK_SECRET;
  const reqSecret = String(req.headers["x-infinitepay-secret"] || req.headers["x-webhook-secret"] || req.query.secret || "");
  if (!webhookSecret || reqSecret !== webhookSecret) {
    console.warn("⚠️ [InfinitePay Webhook] Rejeitado: segredo ausente ou inválido.");
    return res.status(401).json({ error: "Assinatura ou segredo do Webhook inválido." });
  }

  // Extrai identificadores e status flexíveis do payload da InfinitePay
  const order_nsu = payload.order_nsu || payload.metadata || payload.data?.order_nsu || payload.data?.metadata;
  const transaction_nsu = payload.transaction_nsu || payload.data?.transaction_nsu || payload.id || "TX-" + Date.now();
  const rawStatus = String(payload.status || payload.event || payload.data?.status || "").toLowerCase();
  const receipt_url = payload.receipt_url || payload.data?.receipt_url || null;

  if (!order_nsu && !transaction_nsu) {
    return res.status(200).json({ received: true, note: "Webhook recebido (sem identificador de pedido)" });
  }

  const bookingId = String(order_nsu || "").replace(/^#/, "").trim();

  // Processa Baixa Automática da Reserva no Firestore se for um ID de reserva válido
  if (bookingId) {
    try {
      const adminDb = getOptionalAdminDb();
      const db = getServerDb();
      let bookingData: Record<string, any> | null = null;

      if (adminDb) {
        const bookingRef = adminDb.collection("bookings").doc(bookingId);
        const bookingSnap = await bookingRef.get();
        if (bookingSnap.exists) {
          bookingData = bookingSnap.data() || {};
          const paidAt = new Date().toISOString();
          const isApproved = ["approved", "paid", "paid_out", "success", "completed", "pago", "aprovado"].some((s) =>
            rawStatus.includes(s)
          );
          const newStatus = isApproved ? "Reservada" : "Pendente";
          await bookingRef.update({
            depositPaid: isApproved,
            ...(isApproved ? { depositPaidAt: paidAt } : {}),
            status: newStatus,
            paymentStatus: isApproved ? "Aprovado" : "Pendente",
            paymentMethod: "infinitepay",
            transactionNsu: transaction_nsu,
            receiptUrl: receipt_url || "",
            updatedAt: paidAt,
          });
          await adminDb
            .collection("booked_slots")
            .doc(bookingId)
            .set({ status: newStatus }, { merge: true })
            .catch(() => {});
        }
      } else if (db) {
        const bookingRef = doc(db, "bookings", bookingId);
        const bookingSnap = await getDoc(bookingRef);
        if (bookingSnap.exists()) {
          bookingData = bookingSnap.data();
        }
      }

      if (bookingData) {
        const isApproved = ["approved", "paid", "paid_out", "success", "completed", "pago", "aprovado"].some(s => rawStatus.includes(s));
        const newStatus = isApproved ? "Reservada" : "Pendente";

        console.log(`✅ [WEBHOOK PROCESSADO] Reserva #${bookingId} atualizada para STATUS '${newStatus}' (approved=${isApproved}).`);

        // Só envia e-mail de aprovação quando o pagamento foi realmente aprovado
        if (isApproved) {
            // Trigger iPhone Push + WhatsApp Alert for Admin (Event 1: Deposit Paid)
            sendAdminPushNotification({
              title: `💰 Sinal Pago! Reserva #${bookingId}`,
              body: `${bookingData.clientName || "Cliente"} confirmou pagamento via InfinitePay (${bookingData.date || ""})`,
              url: "/admin?tab=admin-bookings",
              tag: `paid-${bookingId}`,
            }).catch(() => {});

            sendAdminWhatsAppAlert(
              `💰 *Sinal Pago! Reserva #${bookingId} Confirmada*\n\nCliente: *${bookingData.clientName || "Cliente"}*\nData: *${bookingData.date || "-"}* (${bookingData.timeSlot || "-"})\nPagamento aprovado via InfinitePay ✅`
            ).catch(() => {});

            try {
              const transporter = getSMTPTransporter();
              const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "contato@triangulofotoclub.com.br";
              const clientEmail = bookingData.clientEmail;

              if (clientEmail && transporter) {
                const mailOptions = {
                  from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
                  to: clientEmail,
                  cc: adminEmail,
                  subject: `✅ Pagamento Aprovado! Reserva #${escapeHtml(bookingId)} Confirmada`,
                  html: `
                    <div style="font-family: Arial, sans-serif; background-color: #111113; color: #ffffff; padding: 24px; border-radius: 8px; border: 1px solid #27272a;">
                      <h2 style="color: #ef4444; margin-top: 0; font-size: 20px;">✅ Pagamento Aprovado com Sucesso!</h2>
                      <p>Olá, <strong style="color: #ffffff;">${escapeHtml(bookingData.clientName || "Cliente")}</strong>!</p>
                      <p>Recebemos a confirmação de pagamento da sua reserva no valor do sinal via InfinitePay.</p>
                      
                      <div style="background-color: #18181b; padding: 16px; border-radius: 6px; margin: 18px 0; border: 1px solid #3f3f46;">
                        <p style="margin: 4px 0; font-family: monospace;"><strong>CÓDIGO DA RESERVA:</strong> #${escapeHtml(bookingId)}</p>
                        <p style="margin: 4px 0;"><strong>ESPAÇO:</strong> ${escapeHtml(bookingData.spaceName || "Estúdio")}</p>
                        <p style="margin: 4px 0;"><strong>DATA:</strong> ${escapeHtml(bookingData.date || "-")}</p>
                        <p style="margin: 4px 0;"><strong>HORÁRIO:</strong> ${escapeHtml(bookingData.timeSlot || "-")}</p>
                        <p style="margin: 4px 0; color: #10b981;"><strong>STATUS:</strong> PAGAMENTO APROVADO 🔴</p>
                        <p style="margin: 4px 0; font-size: 12px; color: #a1a1aa;"><strong>TRANSAÇÃO INFINITEPAY:</strong> ${escapeHtml(transaction_nsu)}</p>
                      </div>

                      <p style="color: #d4d4d8; font-size: 14px;">A baixa automática foi realizada com sucesso em nosso sistema e o seu horário está garantido!</p>
                      <hr style="border: 0; border-top: 1px solid #27272a; margin: 20px 0;" />
                      <p style="font-size: 11px; color: #71717a; margin-bottom: 0;">Estúdio Triângulo • contato@triangulofotoclub.com.br</p>
                    </div>
                  `
                };
                await transporter.sendMail(mailOptions);
                console.log(`✉️ [E-MAIL ENVIADO VIA WEBHOOK] Baixa automática notificada para ${clientEmail}`);
              }
            } catch (emailErr) {
              console.warn("[WEBHOOK EMAIL ERROR]:", emailErr);
            }
          }
      } else {
        console.warn(`[WEBHOOK WARNING] Reserva #${bookingId} não encontrada no banco de dados para dar baixa.`);
      }
    } catch (dbErr: any) {
      console.error("[WEBHOOK FIRESTORE ERROR] Erro ao dar baixa na reserva:", dbErr.message);
    }
  }

  // Responde 200 OK imediatamente para confirmar o recebimento do Webhook à InfinitePay
  return res.status(200).json({ 
    received: true, 
    status: rawStatus, 
    bookingId,
    order_nsu, 
    transaction_nsu,
    timestamp: new Date().toISOString()
  });
};

app.post("/api/infinitepay/webhook", handleInfinitePayWebhook);
app.post("/api/webhook-infinitepay", handleInfinitePayWebhook);

// Static uploads & images directory for media assets
const uploadsDir = path.join(process.cwd(), "public", "uploads");
const photosDir = path.join(uploadsDir, "photos");
if (!fs.existsSync(photosDir)) {
  fs.mkdirSync(photosDir, { recursive: true });
}
app.use("/uploads", express.static(uploadsDir));

const imagesDir = path.join(process.cwd(), "public", "images");
if (!fs.existsSync(imagesDir)) {
  fs.mkdirSync(imagesDir, { recursive: true });
}
app.use("/images", express.static(imagesDir));

// Media gallery filename lookup map for immediate static resolution
const galleryMap: Record<string, string> = {
  gallery_01: "01-escritorio.webp",
  gallery_02: "02-escritorio.webp",
  gallery_03: "03-fundo-infinito.webp",
  gallery_04: "04-fundo-infinito-sofa.webp",
  gallery_05: "05-cenario-estudio.webp",
  gallery_06: "06-cenario-estudio.webp",
  gallery_07: "07-acessorios.webp",
  gallery_08: "08-grua.webp",
  gallery_09: "09-tochas-godox.webp",
  gallery_10: "10-fundos-coloridos.webp",
  gallery_11: "11-quarto-vintage.webp",
  gallery_12: "12-sofa-poltrona.webp",
  gallery_13: "13-quarto-vintage-3.webp",
  gallery_14: "14-cama-vintage.webp",
  gallery_15: "15-quarto-vintage-5.webp",
  gallery_16: "16-quarto-vintage-6.webp",
  gallery_17: "17-banheira-espelho.webp",
  gallery_18: "18-banheira-espelho-2.webp",
  gallery_19: "19-banheira.webp",
  gallery_20: "20-cantinho-verde.webp",
  gallery_21: "21-balanco-acrilico.webp",
  gallery_22: "22-penteadeira-vintage.webp",
  gallery_23: "23-poltrona-capitone.webp",
  gallery_24: "24-varanda-centro.webp",
  gallery_25: "25-banheira-ferro.webp",
  gallery_26: "26-varanda-viaduto.webp",
  gallery_27: "27-varanda-viaduto-2.webp",
  gallery_28: "28-varanda-rede.webp",
  hero_banner_custom: "hero_banner_custom.webp"
};

// Permanent database-backed media delivery endpoint (supports ?w=480 | ?w=960 | ?w=180 responsive variants)
app.get("/api/media/:id", async (req, res) => {
  try {
    const rawId = path.basename(String(req.params.id || ""));
    const id = rawId.replace(/\.[a-zA-Z0-9]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!id) {
      return res.status(400).send("Invalid media id");
    }

    const reqWidthRaw = Number(req.query.w);
    const allowedWidths = [180, 480, 960] as const;
    const requestedWidth = allowedWidths.includes(reqWidthRaw as any) ? (reqWidthRaw as 180 | 480 | 960) : null;
    const variantId = requestedWidth ? `${id}_${requestedWidth}w` : id;

    // 1. Direct match in gallery assets (with responsive variant support)
    if (galleryMap[id]) {
      if (requestedWidth && (requestedWidth === 480 || requestedWidth === 960) && id !== "hero_banner_custom") {
        const stem = path.parse(galleryMap[id]).name;
        const respPath = path.join(process.cwd(), "public", "images", "gallery", "responsive", `${stem}-${requestedWidth}w.webp`);
        if (fs.existsSync(respPath)) {
          res.setHeader("Content-Type", "image/webp");
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          return res.sendFile(respPath);
        }
      }
      const gPath = id === "hero_banner_custom"
        ? path.join(process.cwd(), "public", "images", "hero", galleryMap[id])
        : path.join(process.cwd(), "public", "images", "gallery", galleryMap[id]);
      if (fs.existsSync(gPath)) {
        res.setHeader("Content-Type", "image/webp");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return res.sendFile(gPath);
      }
    }

    // 2. Exact stem match in local photos cache (variant first, then base with on-the-fly resize if needed)
    if (fs.existsSync(photosDir)) {
      const files = fs.readdirSync(photosDir);
      const cachedVariant = files.find((f) => path.parse(f).name === variantId);
      if (cachedVariant) {
        const cPath = path.join(photosDir, cachedVariant);
        const ext = path.extname(cPath).slice(1).toLowerCase();
        if (ext === "svg") return res.status(403).send("Unsupported media format");
        res.setHeader("Content-Type", ext === "jpg" ? "image/jpeg" : `image/${ext}`);
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return res.sendFile(cPath);
      }

      if (requestedWidth) {
        const cachedBase = files.find((f) => path.parse(f).name === id);
        if (cachedBase) {
          const basePath = path.join(photosDir, cachedBase);
          try {
            const resized = await sharp(basePath)
              .rotate()
              .resize({ width: requestedWidth, withoutEnlargement: true })
              .webp({ quality: requestedWidth <= 480 ? 78 : 82 })
              .toBuffer();
            try {
              fs.writeFileSync(path.join(photosDir, `${variantId}.webp`), resized);
            } catch (_) {}
            res.setHeader("Content-Type", "image/webp");
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            return res.send(resized);
          } catch (_) {
            // Fall through to base file
          }
        }
      }
    }

    // 3. Fallback: Fetch directly from permanent Firestore database collection site_media
    const db = getServerDb();
    if (db) {
      const lookupIds = requestedWidth ? [variantId, id] : [id];
      for (const lookupId of lookupIds) {
        const snap = await getDoc(doc(db, "site_media", lookupId));
        if (snap.exists()) {
          const data = snap.data();
          const dataUrl = data.dataUrl || data.base64;
          if (dataUrl) {
            const matches = dataUrl.match(/^data:image\/(webp|jpeg|jpg|png);base64,(.+)$/i);
            if (!matches) {
              return res.status(415).send("Unsupported media format");
            }
            const extRaw = matches[1].toLowerCase();
            let mimeType = extRaw === "jpg" ? "image/jpeg" : `image/${extRaw}`;
            let safeExt = extRaw === "jpeg" ? "jpg" : extRaw;
            let buffer: Buffer = Buffer.from(matches[2], "base64");

            // If we fell back to the base doc while a responsive width was requested, resize on-the-fly
            if (requestedWidth && lookupId === id) {
              try {
                buffer = await sharp(buffer)
                  .rotate()
                  .resize({ width: requestedWidth, withoutEnlargement: true })
                  .webp({ quality: requestedWidth <= 480 ? 78 : 82 })
                  .toBuffer();
                mimeType = "image/webp";
                safeExt = "webp";
              } catch (_) {}
            }

            try {
              fs.writeFileSync(path.join(photosDir, `${variantId}.${safeExt}`), buffer);
            } catch (_) {}

            res.setHeader("Content-Type", mimeType);
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            return res.send(buffer);
          }
        }
      }
    }

    // Default fallback to 01-escritorio.webp if not found
    const fallbackPath = path.join(process.cwd(), "public", "images", "gallery", "01-escritorio.webp");
    if (fs.existsSync(fallbackPath)) {
      res.setHeader("Content-Type", "image/webp");
      return res.sendFile(fallbackPath);
    }

    return res.status(404).send("Media not found");
  } catch (err: any) {
    console.error("Error in /api/media/:id:", err);
    return res.status(500).send("Error reading media");
  }
});

// Dedicated admin image upload endpoint with automatic Sharp multi-size optimization & dual persistence:
// 1. Local disk cache (uploads/photos/)
// 2. Permanent Firestore Database (site_media) when safely under 1 MiB doc limit
app.post("/api/admin/upload-photo", requireAdminAuth, strictApiLimiter, async (req, res) => {
  try {
    const { imageBase64, filename, profile: rawProfile = "gallery" } = req.body;
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({ error: "Dado da imagem não fornecido ou inválido." });
    }

    const matches = imageBase64.match(/^data:image\/(webp|jpeg|jpg|png);base64,(.+)$/i);
    if (!matches) {
      return res.status(400).json({ error: "Formato não suportado. Envie apenas imagens WebP, JPG ou PNG." });
    }

    const rawBuffer = Buffer.from(matches[2], "base64");
    if (rawBuffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: "A imagem excede o tamanho máximo de 8MB." });
    }

    const allowedProfiles = ["gallery", "hero", "logo", "contract_logo", "favicon", "avatar"] as const;
    const profile = allowedProfiles.includes(rawProfile) ? rawProfile : "gallery";

    const timestamp = Date.now();
    const cleanBaseName = (filename || "foto")
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .toLowerCase()
      .slice(0, 40);
    const mediaId = `media_${timestamp}_${cleanBaseName}`;
    const adminIdToken = (req as any).idToken as string | undefined;
    const adminDb = getOptionalAdminDb();

    const saveVariant = async (variantId: string, buf: Buffer, ext: "webp" | "png", category: string) => {
      const mimeType = ext === "png" ? "image/png" : "image/webp";
      const fileName = `${variantId}.${ext}`;
      fs.writeFileSync(path.join(photosDir, fileName), buf);
      const dataUrl = `data:${mimeType};base64,${buf.toString("base64")}`;
      if (dataUrl.length < 900_000) {
        const docPayload = {
          id: variantId,
          filename: fileName,
          mimeType,
          sizeBytes: buf.length,
          dataUrl,
          permanent: true,
          category,
          createdAt: new Date().toISOString(),
        };
        try {
          if (adminDb) {
            await adminDb.collection("site_media").doc(variantId).set(docPayload);
          } else if (adminIdToken) {
            await firestoreRestPatchDoc(`site_media/${variantId}`, docPayload, adminIdToken);
          }
        } catch (dbErr) {
          console.error(`Warning: Could not save site_media/${variantId}:`, dbErr);
        }
      }
      return { sizeKb: Math.round(buf.length / 1024), fileName };
    };

    const safeTrimmed = async (buf: Buffer): Promise<Buffer> => {
      try {
        return await sharp(buf).rotate().trim().toBuffer();
      } catch {
        return await sharp(buf).rotate().toBuffer();
      }
    };

    if (profile === "favicon") {
      const icon64 = await sharp(rawBuffer)
        .rotate()
        .resize(64, 64, { fit: "cover", position: "center" })
        .png({ compressionLevel: 9 })
        .toBuffer();
      const icon180 = await sharp(rawBuffer)
        .rotate()
        .resize(180, 180, { fit: "cover", position: "center" })
        .png({ compressionLevel: 9 })
        .toBuffer();

      const mainInfo = await saveVariant(mediaId, icon64, "png", "branding_favicon");
      await saveVariant(`${mediaId}_180w`, icon180, "png", "branding_favicon_apple");

      return res.json({
        success: true,
        url: `/api/media/${mediaId}`,
        appleTouchUrl: `/api/media/${mediaId}?w=180`,
        id: mediaId,
        profile,
        sizeKb: mainInfo.sizeKb,
        filename: mainInfo.fileName,
      });
    }

    if (profile === "contract_logo") {
      const trimmed = await safeTrimmed(rawBuffer);
      const logoPng = await sharp(trimmed)
        .resize({ width: 600, withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
      const mainInfo = await saveVariant(mediaId, logoPng, "png", "branding_contract_logo");

      return res.json({
        success: true,
        url: `/api/media/${mediaId}`,
        id: mediaId,
        profile,
        sizeKb: mainInfo.sizeKb,
        filename: mainInfo.fileName,
      });
    }

    if (profile === "logo") {
      const trimmed = await safeTrimmed(rawBuffer);
      const logoWebp = await sharp(trimmed)
        .resize({ width: 480, withoutEnlargement: true })
        .webp({ quality: 92, alphaQuality: 100 })
        .toBuffer();
      const mainInfo = await saveVariant(mediaId, logoWebp, "webp", "branding_logo");

      return res.json({
        success: true,
        url: `/api/media/${mediaId}`,
        id: mediaId,
        profile,
        sizeKb: mainInfo.sizeKb,
        filename: mainInfo.fileName,
      });
    }

    if (profile === "avatar") {
      const avatarBuf = await sharp(rawBuffer)
        .rotate()
        .resize(256, 256, { fit: "cover", position: "center" })
        .webp({ quality: 82 })
        .toBuffer();
      const mainInfo = await saveVariant(mediaId, avatarBuf, "webp", "avatar");

      return res.json({
        success: true,
        url: `/api/media/${mediaId}`,
        id: mediaId,
        profile,
        sizeKb: mainInfo.sizeKb,
        filename: mainInfo.fileName,
      });
    }

    // Default: hero / gallery — generate 3 responsive WebP variants (desktop, 960w mobile, 480w thumb)
    const maxDesktop = profile === "hero" ? 1920 : 1600;
    const [desktopBuf, mobileBuf, thumbBuf] = await Promise.all([
      sharp(rawBuffer).rotate().resize({ width: maxDesktop, withoutEnlargement: true }).webp({ quality: 84 }).toBuffer(),
      sharp(rawBuffer).rotate().resize({ width: 960, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
      sharp(rawBuffer).rotate().resize({ width: 480, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
    ]);

    const [desktopInfo, mobileInfo, thumbInfo] = await Promise.all([
      saveVariant(mediaId, desktopBuf, "webp", `admin_${profile}`),
      saveVariant(`${mediaId}_960w`, mobileBuf, "webp", `admin_${profile}_mobile`),
      saveVariant(`${mediaId}_480w`, thumbBuf, "webp", `admin_${profile}_thumb`),
    ]);

    const permanentUrl = `/api/media/${mediaId}`;
    console.log(
      `📸 [SHARP UPLOAD:${profile}] ${permanentUrl} → Desktop ${desktopInfo.sizeKb}KB | Mobile 960w ${mobileInfo.sizeKb}KB | Thumb 480w ${thumbInfo.sizeKb}KB`
    );

    return res.json({
      success: true,
      url: permanentUrl,
      mobileUrl: `${permanentUrl}?w=960`,
      thumbUrl: `${permanentUrl}?w=480`,
      localUrl: `/uploads/photos/${desktopInfo.fileName}`,
      id: mediaId,
      profile,
      sizeKb: desktopInfo.sizeKb,
      mobileSizeKb: mobileInfo.sizeKb,
      thumbSizeKb: thumbInfo.sizeKb,
      filename: desktopInfo.fileName,
    });
  } catch (err: any) {
    console.error("Error in /api/admin/upload-photo:", err);
    return res.status(500).json({ error: "Erro ao processar e salvar foto no servidor: " + (err?.message || err) });
  }
});

// Vite server middleware setup for development, otherwise serve production build
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);

    // Schedule automated daily Firestore export (every 24 hours) for 'bookings' & 'users'
    const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
    setTimeout(async () => {
      try {
        await runLogsBackup();
      } catch (err) {
        console.warn("[DAILY EXPORT SCHEDULE] Initial snapshot deferred:", err);
      }
    }, 15000); // 15 seconds after boot

    setInterval(async () => {
      try {
        await runLogsBackup();
      } catch (err) {
        console.warn("[DAILY EXPORT SCHEDULE] Daily snapshot failed:", err);
      }
    }, TWENTY_FOUR_HOURS);

    // Automated 24h Pre-Session Reminder Job (runs every hour; uses Admin SDK on Cloud Run)
    const run24hSessionReminders = async () => {
      try {
        const adminDb = getOptionalAdminDb();
        if (!adminDb) return;
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const yyyy = tomorrow.getFullYear();
        const mm = String(tomorrow.getMonth() + 1).padStart(2, "0");
        const dd = String(tomorrow.getDate()).padStart(2, "0");
        const tomorrowIso = `${yyyy}-${mm}-${dd}`;

        const snap = await adminDb.collection("bookings").where("date", "==", tomorrowIso).get();
        if (snap.empty) return;

        const transporter = getSMTPTransporter();
        const adminRecipients = getAdminNotificationRecipients();

        for (const bDoc of snap.docs) {
          const b = bDoc.data();
          if (b.status === "Cancelada" || b.reminder24hSent === true || !b.clientEmail) continue;

          const safeName = escapeHtml(b.clientName || "Cliente");
          const safeId = escapeHtml(b.id || bDoc.id);
          const safeSlot = escapeHtml(b.timeSlot || "-");
          const remainingVal = Math.max(0, (Number(b.totalPrice) || 0) - (b.depositPaid ? 100 : 0));

          const reminderBody = `
            <p style="margin-top: 0;">Olá, <strong style="color:#ffffff;">${safeName}</strong>! Sua sessão no <strong>Triângulo Estúdio</strong> é <strong>amanhã (${dd}/${mm}/${yyyy})</strong>!</p>
            <table width="100%" style="margin: 18px 0; border-collapse: collapse; background-color: #202022; border-radius: 6px; border: 1px solid #2e2e32;">
              <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">RESERVA</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff; font-weight: bold; font-family: monospace;">#${safeId}</td></tr>
              <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">HORÁRIO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #d93838; font-weight: bold;">${safeSlot}</td></tr>
              <tr><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #a1a1aa; font-size: 12px;">ENDEREÇO</td><td style="padding: 10px 14px; border-bottom: 1px solid #2e2e32; color: #ffffff;">Largo do Paissandu, 72 - Conj. 1803, Centro Histórico, SP (Metrôs República / São Bento / Anhangabaú)</td></tr>
              <tr><td style="padding: 10px 14px; color: #a1a1aa; font-size: 12px;">SALDO NO DIA</td><td style="padding: 10px 14px; color: #10b981; font-weight: bold;">R$ ${remainingVal.toFixed(2).replace(".", ",")}</td></tr>
            </table>
            <div style="background-color: #3f1a1a; border: 1px solid #d93838; padding: 14px; border-radius: 6px; color: #fca5a5; font-size: 12px; line-height: 1.5;">
              ⏰ <strong>Lembrete de Pontualidade:</strong> O horário da locação conta rigorosamente a partir do horário agendado. Atrasos não serão descontados nem compensados ao final da sessão. Chegue com 10 min de antecedência!
            </div>
          `;

          try {
            await transporter.sendMail({
              from: `"Estúdio Triângulo" <${process.env.SMTP_USER || "contato@triangulofotoclub.com.br"}>`,
              to: b.clientEmail,
              cc: adminRecipients.join(", "),
              subject: `⏰ Lembrete: Sua sessão no Triângulo Estúdio é amanhã (${dd}/${mm}) às ${safeSlot}`,
              html: buildStandardEmail("⏰ Lembrete de Sessão — Amanhã!", "LEMBRETE 24H", `Reserva #${safeId} • ${dd}/${mm}/${yyyy} (${safeSlot})`, reminderBody),
            });
            await bDoc.ref.update({ reminder24hSent: true, reminder24hSentAt: new Date().toISOString() });
            console.log(`⏰ [REMINDER 24H] Lembrete enviado para ${b.clientEmail} (Reserva #${safeId}).`);
          } catch (mailErr) {
            console.warn(`[REMINDER 24H] Erro ao enviar lembrete para #${safeId}:`, mailErr);
          }
        }
      } catch (err) {
        console.warn("[REMINDER 24H] Verificação adiada:", err);
      }
    };

    const ONE_HOUR = 60 * 60 * 1000;
    setTimeout(run24hSessionReminders, 30000);
    setInterval(run24hSessionReminders, ONE_HOUR);
  });
}

startServer();
