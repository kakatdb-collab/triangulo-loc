/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  X, User, Lock, Mail, Phone, Calendar, MessageSquare, ShieldAlert,
  Upload, Check, CreditCard, ChevronRight, Settings, Plus, Trash2, 
  Sparkles, Bell, Send, Image as ImageIcon, Key, RefreshCw, AlertTriangle,
  Activity, Eye, EyeOff, MousePointer, BarChart2, Download, Database, HardDrive,
  Zap, Gauge, FileText, Star, Users, UserCheck, Shield, ShieldCheck, Layers, Award,
  Sliders, Camera, Edit3, CheckCircle2, Power, Search, Maximize2, Minimize2, Globe, Clock, Video
} from "lucide-react";
import { 
  auth, db, signInWithEmailAndPassword, createUserWithEmailAndPassword, 
  sendPasswordResetEmail, signOut, onAuthStateChanged, doc, setDoc, getDoc, updateDoc, deleteDoc,
  collection, getDocs, query, where, orderBy, limit, addDoc, onSnapshot, FirebaseUser,
  handleFirestoreError, OperationType, cleanFirestoreData, uploadFileToStorage,
  googleProvider, signInWithPopup
} from "../lib/firebase";
import { logSecurityEvent, logActivityEvent, checkRateLimit, SecurityLog, ActivityLog, BehaviorLog, MarketingSettings, DEFAULT_MARKETING_SETTINGS, trackConversionEvent } from "../lib/analytics";
import { VitalMetricLog } from "../lib/vitals";
import { Booking, Equipment, SeoSettings } from "../types";
import RentalContractModal from "./RentalContractModal";
import AdminAnalyticsDashboard from "./AdminAnalyticsDashboard";
import AdminPushBanner from "./AdminPushBanner";
import { AdminSeoSettings, DEFAULT_SEO_SETTINGS } from "./AdminSeoSettings";
import { sanitizeText, sanitizeEmail, sanitizePhone, sanitizeCpfCnpj, isSuspiciousInput } from "../lib/sanitize";
import { formatVideoEmbedUrl } from "../lib/videoUtils";
import { DEFAULT_PRISMA_PHOTOS } from "./Spaces";
import { processAndOptimizeImageFile, ImageOptimizationProfile } from "../lib/imageOptimizer";
import { DEFAULT_BRANDING, BrandingSettings, applyFaviconToDocument } from "../lib/branding";
import { CouponItem, DEFAULT_COUPONS, buildGoogleCalendarUrl } from "../lib/couponsAndCalendar";
import {
  CoworkPlan,
  DEFAULT_COWORK_PLANS,
  normalizeCoworkPlan,
  sortCoworkPlans,
} from "../lib/coworkPlans";
import {
  ReferralRecord,
  RewardCouponRecord,
  generateRewardCode,
  computeLoyaltyProgress,
} from "../lib/promotions";
import {
  ClientCreditItem,
  BookingInspection,
  getClientActiveCredits,
  getCreditDaysRemaining,
  create30DayCredit,
} from "../lib/credits";

// Helper function to concatenate classes cleanly
function cn(...classes: (string | undefined | null | boolean)[]) {
  return classes.filter(Boolean).join(" ");
}

// Parse booking scheduled date (YYYY-MM-DD or DD/MM/YYYY) + start time into a sortable timestamp
function parseBookingScheduleTime(dateStr?: string, timeSlot?: string): number {
  if (!dateStr) return Number.MAX_SAFE_INTEGER;
  const clean = dateStr.trim();
  let year = 0;
  let month = 0;
  let day = 0;

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split("-").map(Number);
    year = y; month = m; day = d;
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(clean)) {
    const [d, m, y] = clean.split("/").map(Number);
    year = y; month = m; day = d;
  } else {
    const parsed = Date.parse(clean);
    return isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
  }

  let hours = 0;
  let minutes = 0;
  if (timeSlot) {
    const timeMatch = timeSlot.match(/(\d{1,2}):(\d{2})/);
    if (timeMatch) {
      hours = parseInt(timeMatch[1], 10) || 0;
      minutes = parseInt(timeMatch[2], 10) || 0;
    }
  }

  return new Date(year, month - 1, day, hours, minutes, 0, 0).getTime();
}

function parseCreatedTime(createdAt?: string, fallbackDate?: string, fallbackSlot?: string): number {
  if (createdAt) {
    const clean = createdAt.trim();
    const isoTs = Date.parse(clean);
    if (!isNaN(isoTs)) return isoTs;
    // Handle DD/MM/YYYY[, HH:MM:SS]
    const brMatch = clean.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (brMatch) {
      const [, d, m, y, hh = "0", mm = "0", ss = "0"] = brMatch;
      return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)).getTime();
    }
  }
  return parseBookingScheduleTime(fallbackDate, fallbackSlot);
}

function formatBookingDateBr(dateStr?: string): string {
  if (!dateStr) return "Data não informada";
  const clean = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split("-");
    return `${d}/${m}/${y}`;
  }
  return clean;
}

function getBookingDayBadge(dateStr?: string): { label: string; className: string } | null {
  if (!dateStr) return null;
  const ts = parseBookingScheduleTime(dateStr, "00:00");
  if (!isFinite(ts) || ts === Number.MAX_SAFE_INTEGER) return null;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const tomorrowStart = todayStart + 24 * 60 * 60 * 1000;
  if (ts >= todayStart && ts < tomorrowStart) {
    return { label: "HOJE", className: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
  }
  if (ts >= tomorrowStart) {
    return { label: "AGENDADA", className: "bg-sky-500/15 text-sky-300 border-sky-500/30" };
  }
  return { label: "ANTERIOR", className: "bg-zinc-800 text-zinc-400 border-white/10" };
}

/**
 * Compress and convert uploaded image files to optimized WebP / JPEG format
 */
async function compressImageFile(file: File, maxWidth = 1200, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = Math.max(width, 1);
        canvas.height = Math.max(height, 1);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          try {
            const webp = canvas.toDataURL("image/webp", quality);
            if (webp && webp.startsWith("data:image/webp")) {
              resolve(webp);
              return;
            }
          } catch (_) {}
          resolve(canvas.toDataURL("image/jpeg", quality));
        } else {
          resolve((e.target?.result as string) || "");
        }
      };
      img.onerror = () => resolve((reader.result as string) || "");
      img.src = (e.target?.result as string) || "";
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads image permanently stored in the Firestore database (site_media) with local disk caching
 * and automatic Sharp multi-size responsive optimization on the server (1920w/1600w, 960w mobile, 480w thumb).
 */
async function uploadOrProcessPhoto(
  file: File,
  maxWidth = 1600,
  quality = 0.84,
  profile: ImageOptimizationProfile = "gallery"
): Promise<string> {
  // 1. Pre-optimize in browser to keep upload fast and stay well under server limits
  let compressedBase64: string;
  try {
    const processed = await processAndOptimizeImageFile(file, profile);
    compressedBase64 = processed.webpUrl;
  } catch {
    compressedBase64 = await compressImageFile(file, maxWidth, quality);
  }

  // 2. Try saving permanently via /api/admin/upload-photo (Sharp generates 480w, 960w, desktop + Firestore site_media)
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (idToken) headers["Authorization"] = `Bearer ${idToken}`;

    const res = await fetch("/api/admin/upload-photo", {
      method: "POST",
      headers,
      body: JSON.stringify({
        imageBase64: compressedBase64,
        filename: file.name,
        profile,
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.url) {
        return data.url;
      }
    }
  } catch (err) {
    console.warn("Upload via /api/admin/upload-photo indisponível, gravando direto no Firestore:", err);
  }

  // 3. Fallback: Save directly to Firestore site_media collection
  try {
    const timestamp = Date.now();
    const cleanName = file.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 30);
    const mediaId = `media_${timestamp}_${cleanName}`;
    await setDoc(doc(db, "site_media", mediaId), {
      id: mediaId,
      filename: file.name,
      mimeType: "image/webp",
      dataUrl: compressedBase64,
      permanent: true,
      category: "client_upload",
      createdAt: new Date().toISOString()
    });
    return `/api/media/${mediaId}`;
  } catch (err) {
    console.warn("Erro no fallback direto do Firestore:", err);
  }

  // 4. Return compressed dataUrl if server and firestore offline
  return compressedBase64;
}

interface CustomerPanelProps {
  isOpen: boolean;
  onClose: () => void;
  // Allows pre-selecting a booking to pay signal
  initialBookingToPay?: Booking | null;
  onPaymentSuccess?: () => void;
  // Dedicated iPhone/PWA standalone /admin app mode
  standaloneAppMode?: boolean;
  initialTab?: string;
}

export default function CustomerPanel({
  isOpen,
  onClose,
  initialBookingToPay,
  onPaymentSuccess,
  standaloneAppMode = false,
  initialTab,
}: CustomerPanelProps) {
  // Auth state
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [role, setRole] = useState<"client" | "admin">("client");
  const [profileName, setProfileName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileAvatar, setProfileAvatar] = useState("");
  const [loading, setLoading] = useState(true);

  // Forms
  const [isRegistering, setIsRegistering] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [authError, setAuthError] = useState("");
  const [authSuccess, setAuthSuccess] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  // General Tabs
  // Client: "bookings" | "write-testimonial" | "profile" | "chat"
  // Admin: "admin-bookings" | "admin-users" | "admin-hero" | "admin-spaces" | "admin-plans" | "admin-simulator" | "admin-testimonials" | "admin-chat" | "admin-logs" | "admin-seo-marketing"
  const [activeTab, setActiveTab] = useState<string>("bookings");
  const [seoMarketingSubTab, setSeoMarketingSubTab] = useState<"seo" | "ads">("seo");
  const [bookingsSubTab, setBookingsSubTab] = useState<"bookings" | "analytics">("bookings");
  const [bookingSortMode, setBookingSortMode] = useState<"latest_created" | "schedule_desc" | "schedule_asc">("latest_created");
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>("Todas");
  const [bookingSearchQuery, setBookingSearchQuery] = useState<string>("");

  // Refine Admin Patterns: Non-blocking Toast, Inline Quick Reschedule & Bulk Selection
  const [panelToast, setPanelToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const panelToastTimerRef = useRef<number | null>(null);
  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>("");
  const [rescheduleSlot, setRescheduleSlot] = useState<string>("");
  const [rescheduleSaving, setRescheduleSaving] = useState<boolean>(false);
  const [selectedBookingIds, setSelectedBookingIds] = useState<string[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState<boolean>(false);

  // 30-day Cancellation Credit Wallet, Digital Inspection Checklist & Post-Session Email
  const [clientCredits, setClientCredits] = useState<ClientCreditItem[]>([]);
  const [bookingInspections, setBookingInspections] = useState<Record<string, BookingInspection>>({});
  const [inspectingBookingId, setInspectingBookingId] = useState<string | null>(null);
  const [inspectionDraft, setInspectionDraft] = useState<BookingInspection | null>(null);
  const [savingInspection, setSavingInspection] = useState<boolean>(false);
  const [sendingPostSessionId, setSendingPostSessionId] = useState<string | null>(null);

  const showPanelToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setPanelToast({ message, type });
    if (panelToastTimerRef.current) {
      window.clearTimeout(panelToastTimerRef.current);
    }
    panelToastTimerRef.current = window.setTimeout(() => {
      setPanelToast(null);
    }, 4500);
  };

  // Branding (Logo & Favicon) + Client Media Downloads
  const [brandingSettings, setBrandingSettings] = useState<BrandingSettings>(DEFAULT_BRANDING);
  const [brandingSaveMsg, setBrandingSaveMsg] = useState("");
  const [isUploadingBranding, setIsUploadingBranding] = useState<string | null>(null);
  const [downloadingAllPhotos, setDownloadingAllPhotos] = useState(false);
  const [copiedMediaUrl, setCopiedMediaUrl] = useState<string | null>(null);

  // Admin Coupons Manager
  const [couponsList, setCouponsList] = useState<CouponItem[]>(DEFAULT_COUPONS);
  const [newCouponCode, setNewCouponCode] = useState("");
  const [newCouponType, setNewCouponType] = useState<"percent" | "fixed">("percent");
  const [newCouponValue, setNewCouponValue] = useState(10);
  const [newCouponLabel, setNewCouponLabel] = useState("");
  const [couponSaveMsg, setCouponSaveMsg] = useState("");

  // Promotions: Referrals ("Indique e Ganhe") & 10h Loyalty Rewards
  const [myReferrals, setMyReferrals] = useState<ReferralRecord[]>([]);
  const [allReferrals, setAllReferrals] = useState<ReferralRecord[]>([]);
  const [myRewardCoupons, setMyRewardCoupons] = useState<RewardCouponRecord[]>([]);
  const [allRewardCoupons, setAllRewardCoupons] = useState<RewardCouponRecord[]>([]);
  const [friendEmailInput, setFriendEmailInput] = useState("");
  const [friendNameInput, setFriendNameInput] = useState("");
  const [referralMsg, setReferralMsg] = useState("");
  const [referralSubmitting, setReferralSubmitting] = useState(false);

  // Admin Manual Slot Blocking (Maintenance / Internal Event)
  const [manualBlocks, setManualBlocks] = useState<Array<{ id: string; date: string; timeSlot: string; status?: string }>>([]);
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [blockDate, setBlockDate] = useState("");
  const [blockStart, setBlockStart] = useState("08:00");
  const [blockEnd, setBlockEnd] = useState("12:00");
  const [blockMsg, setBlockMsg] = useState("");
  const autoIssuedMilestonesRef = useRef<Set<string>>(new Set());

  // Client Dashboard Bookings & Chat states
  const [myBookings, setMyBookings] = useState<Booking[]>([]);
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [newMsg, setNewMsg] = useState("");

  // Contract Modal State
  const [contractBooking, setContractBooking] = useState<Booking | null>(null);
  const [isContractOpen, setIsContractOpen] = useState(false);

  // Client Testimonial Form
  const [testimonialRating, setTestimonialRating] = useState(5);
  const [testimonialQuote, setTestimonialQuote] = useState("");
  const [testimonialRole, setTestimonialRole] = useState("");
  const [testimonialSuccess, setTestimonialSuccess] = useState("");
  const [testimonialLoading, setTestimonialLoading] = useState(false);

  // Payment State (InfinitePay R$ 100 fixed deposit)
  const [bookingToPay, setBookingToPay] = useState<Booking | null>(null);
  const [payFullBooking, setPayFullBooking] = useState(false);
  const [paymentStep, setPaymentStep] = useState<"method" | "pix" | "card" | "success">("method");
  const [cardHolder, setCardHolder] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [paying, setPaying] = useState(false);
  const [pixQr, setPixQr] = useState("");
  const [pixCopied, setPixCopied] = useState(false);

  // Admin Panel States
  const [allBookings, setAllBookings] = useState<Booking[]>([]);
  const [bookingFilter, setBookingFilter] = useState<string>("All");

  // Admin Users & Photographer Frequency State
  const [usersList, setUsersList] = useState<any[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState("");

  // Admin Chat States
  const [adminMessagesUsers, setAdminMessagesUsers] = useState<any[]>([]);
  const [adminSelectedUserId, setAdminSelectedUserId] = useState<string>("");
  const [adminSelectedUserName, setAdminSelectedUserName] = useState<string>("");
  const [adminChatMessages, setAdminChatMessages] = useState<any[]>([]);
  const [adminNewMsg, setAdminNewMsg] = useState("");

  // Admin CMS - Hero Banner
  const [heroSettings, setHeroSettings] = useState<{
    title1: string;
    title2: string;
    badge: string;
    description: string;
    bgImage: string;
    heroPhotos: Array<{ url: string; mobileUrl?: string; caption?: string; webpSizeKb?: number }>;
    btnPrimary: string;
    btnSecondary: string;
  }>({
    title1: "ESTÚDIO TRIÂNGULO",
    title2: "FOTOCLUB",
    badge: "Espaço Criativo Premium",
    description: "O estúdio mais completo, barato e acessível no Centro de São Paulo (Largo do Paissandu, próximo ao metrô). 90m² climatizados com ciclorama em U, camarim e iluminação inclusa.",
    bgImage: "https://triangulofotoclub.com.br/locacao/estudio/03-Fundo_Infinito_ciclorama.webp",
    heroPhotos: [
      {
        url: "https://triangulofotoclub.com.br/locacao/estudio/03-Fundo_Infinito_ciclorama.webp",
        mobileUrl: "https://triangulofotoclub.com.br/locacao/estudio/03-Fundo_Infinito_ciclorama.webp",
        caption: "Ciclorama em U - Estúdio Triângulo"
      }
    ],
    btnPrimary: "RESERVAR HORÁRIO",
    btnSecondary: "Conhecer Estúdios"
  });
  const [heroSaveSuccess, setHeroSaveSuccess] = useState("");
  const [isUploadingHeroBanner, setIsUploadingHeroBanner] = useState(false);

  // Admin CMS - Seção Conceito & Vídeos da Locação
  const [conceptSettings, setConceptSettings] = useState({
    badge: "Sobre Nós",
    title: "Nossa Base",
    description: "Escolhemos o triângulo para representar o nosso fotoclube por ser uma simbologia forte e com profunda relação com a fotografia: ele representa a relação entre os princípios básicos da exposição (ISO, diafragma, e velocidade do obturador) e os três pilares fundamentais que sustentam nossas produções corporativas, comerciais e autorais: Equipamento, Ambiente e Conexão.",
    videoUrls: [
      "https://www.youtube.com/embed/wjVz3E63tSM?autoplay=1&mute=1&loop=1&playlist=wjVz3E63tSM&controls=1"
    ],
    pillar1Title: "Equipamento",
    pillar1Desc: "Flashes Profoto de alto rendimento, acessórios de modelagem e câmeras de médio formato à disposição imediata para viabilizar seus projetos sem travas técnicas.",
    pillar2Title: "Ambiente",
    pillar2Desc: "Estúdios com arquitetura inteligente, climatizados, espaços amplos, isolamento acústico e luz natural abundante para total conforto e foco mental absoluto.",
    pillar3Title: "Conexão",
    pillar3Desc: "Muito mais que um espaço físico: um autêntico fotoclube para trocar referências, enriquecer portfólios, promover workshops e catalisar novos negócios em rede.",
    isoTitle: "ISO",
    isoDesc: "Representa a capacidade do sensor do clube em reagir à luz. Controla o grão conceitual e a pureza digital.",
    diafragmaTitle: "Diafragma",
    diafragmaDesc: "Define a profundidade de campo, controlando o bokeh de fundo e a nitidez dos detalhes do seu objeto principal.",
    obturadorTitle: "Obturador",
    obturadorDesc: "Modula a passagem temporal de luz: desde congelamentos instantâneos até rastros delicados de longa exposição."
  });
  const [conceptSaveSuccess, setConceptSaveSuccess] = useState("");

  // Admin CMS - Spaces / Nosso Espaço (Seção Completa)
  const [spaceSettings, setSpaceSettings] = useState({
    headerBadge: "Nosso Espaço",
    headerDesc: "Um estúdio completo, flexível e totalmente equipado no coração de São Paulo. Conheça cada detalhe através da nossa galeria exclusiva.",
    name: "Triângulo Estúdio",
    subtitle: "O infinito branco e iluminação profissional",
    description: "Equipado com um ciclorama(fundo infinito) de madeira branco em 'U', pé direito de 3m, Largura 3M, Profundidade 3M e mais 3 metros de recuo, trás ainda uma estrutura aérea de trilhos para iluminação. Perfeito para editoriais de moda, campanhas publicitárias de grande porte, videoclipes e produções que necessitam de fundo infinito ou iluminação técnica avançada.",
    hourlyRate: 100,
    halfDayRate: 350,
    fullDayRate: 700,
    capacity: 15,
    area: "90m²",
    features: [
      "Trilhos aéreos",
      "3 Tochas de estúdio Godox com modificadores.",
      "Cortinas Blackout",
      "Copa",
      "Camarim (usando o ambiente do quarto cênico como camarim)."
    ],
    manualUrl: "https://triangulofotoclub.com.br/locacao/estudio/pdf%20locac%CC%A7a%CC%83o.pdf",
    manualTitle: "Baixe nosso Manual",
    manualDesc: "Confira todas as especificações técnicas, regras do estúdio e informações detalhadas sobre as salas do Triângulo.",
    assistanceTitle: "Precisa de assistência técnica em seu ensaio?",
    assistanceDesc: "Nossos estúdios contam com assistência presencial de setup e auxílio básico de briefing. Você também pode alugar assistentes fotográficos avançados diretamente no nosso formulário abaixo."
  });
  const [spacePhotos, setSpacePhotos] = useState<Array<{ url: string; caption: string }>>(DEFAULT_PRISMA_PHOTOS);
  const [spaceSaveMsg, setSpaceSaveMsg] = useState("");
  const [gallerySaveMsg, setGallerySaveMsg] = useState("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [substitutingPhotoIdx, setSubstitutingPhotoIdx] = useState<number | null>(null);
  const [photoSubstitutionSuccessIdx, setPhotoSubstitutionSuccessIdx] = useState<number | null>(null);
  const [newPhotoCaption, setNewPhotoCaption] = useState("");
  const [newFeatureText, setNewFeatureText] = useState("");
  const [photoFilter, setPhotoFilter] = useState("");

  const [spacesList, setSpacesList] = useState<any[]>([]);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceSubtitle, setNewSpaceSubtitle] = useState("");
  const [newSpaceDesc, setNewSpaceDesc] = useState("");
  const [newSpaceHourly, setNewSpaceHourly] = useState(100);
  const [newSpaceHalfDay, setNewSpaceHalfDay] = useState(350);
  const [newSpaceFullDay, setNewSpaceFullDay] = useState(700);
  const [newSpaceCapacity, setNewSpaceCapacity] = useState(15);
  const [newSpaceArea, setNewSpaceArea] = useState("90m²");
  const [newSpaceFeatures, setNewSpaceFeatures] = useState("Ciclorama em U, Camarim, Cortinas Blackout, Copa");

  // Admin CMS - Coworking Plans (Full CRUD: Create, Edit, Toggle Active/Featured, Delete)
  const [plansList, setPlansList] = useState<CoworkPlan[]>([]);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanPrice, setNewPlanPrice] = useState<number>(400);
  const [newPlanHours, setNewPlanHours] = useState<number>(12);
  const [newPlanOrder, setNewPlanOrder] = useState<number>(1);
  const [newPlanFeatured, setNewPlanFeatured] = useState<boolean>(false);
  const [newPlanBadgeText, setNewPlanBadgeText] = useState<string>("Mais Escolhido");
  const [newPlanActive, setNewPlanActive] = useState<boolean>(true);
  const [newPlanFeatures, setNewPlanFeatures] = useState(
    "12hrs locação\nSegunda a Domingo das 9hrs às 22hrs\n5% em Workshop\nFundo Colorido\nIluminação pra vídeo"
  );
  const [planSaveMsg, setPlanSaveMsg] = useState("");
  const [planBusy, setPlanBusy] = useState(false);

  // Admin Testimonials List & Moderation
  const [testimonialsList, setTestimonialsList] = useState<any[]>([]);

  // Admin Simulator & Assets/Hardware Control
  const [simulatorHourly, setSimulatorHourly] = useState(100);
  const [simulatorHalfDay, setSimulatorHalfDay] = useState(350);
  const [simulatorFullDay, setSimulatorFullDay] = useState(700);
  const [infinitePayHandle, setInfinitePayHandle] = useState("daluz_jef");
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [newEquipName, setNewEquipName] = useState("");
  const [newEquipCategory, setNewEquipCategory] = useState<"lighting" | "camera" | "grip" | "scenery">("lighting");
  const [newEquipPrice, setNewEquipPrice] = useState(50);
  const [newEquipDesc, setNewEquipDesc] = useState("");
  const [assetSaveMsg, setAssetSaveMsg] = useState("");

  // Admin SEO & AI Search Engine CMS
  const [seoSettings, setSeoSettings] = useState<SeoSettings>(DEFAULT_SEO_SETTINGS);
  const [isSavingSeo, setIsSavingSeo] = useState(false);

  // Admin Marketing & Integrations CMS
  const [marketingSettings, setMarketingSettings] = useState<MarketingSettings>(DEFAULT_MARKETING_SETTINGS);
  const [marketingSaveSuccess, setMarketingSaveSuccess] = useState("");

  // Admin Logs & Telemetry
  const [securityLogs, setSecurityLogs] = useState<SecurityLog[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [behaviorLogs, setBehaviorLogs] = useState<BehaviorLog[]>([]);
  const [vitalsLogs, setVitalsLogs] = useState<VitalMetricLog[]>([]);
  const [adminLogsSubTab, setAdminLogsSubTab] = useState<"security" | "activity" | "behavior" | "vitals">("security");
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupMsg, setBackupMsg] = useState("");
  const [backupFiles, setBackupFiles] = useState<any[]>([]);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const adminChatEndRef = useRef<HTMLDivElement>(null);

  const fetchBackupList = async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/admin/list-backups", {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : {}
      });
      if (res.ok) {
        const data = await res.json();
        setBackupFiles(data.backups || []);
      } else {
        console.warn("Server returned non-200 for backup list:", res.status);
      }
    } catch (err) {
      console.warn("Could not list server backup files (API offline or client CORS):", err);
    }
  };

  const triggerManualBackup = async () => {
    setBackupLoading(true);
    setBackupMsg("");
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/admin/trigger-backup", {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : {}
      });
      const data = await res.json();
      if (data.success) {
        const counts = data.counts || {};
        const csStatus = data.cloudStorageStatus ? ` | GCS: ${data.cloudStorageStatus}` : "";
        setBackupMsg(`✅ Backup exportado! (${counts.bookingsCount || 0} reservas, ${counts.usersCount || 0} usuários, ${counts.securityLogsCount || 0} logs${csStatus})`);
        fetchBackupList();
      } else {
        setBackupMsg("❌ Erro ao exportar backup: " + (data.error || "Desconhecido"));
      }
    } catch (err: any) {
      setBackupMsg("❌ Erro de comunicação ao acionar backup.");
    } finally {
      setBackupLoading(false);
    }
  };

  // Session inactivity & Fullscreen states
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [sessionTimeLeft, setSessionTimeLeft] = useState<number>(1800); // 30 minutes in seconds
  const lastActivityRef = useRef<number>(Date.now());
  const isPersistentAppSession =
    standaloneAppMode ||
    (typeof window !== "undefined" &&
      (window.matchMedia?.("(display-mode: standalone)")?.matches ||
        Boolean((window.navigator as any)?.standalone)));

  // Inactivity session timer hook (disabled in installed App/PWA — stays logged in until manual Logout)
  useEffect(() => {
    if (!user || isPersistentAppSession) return;

    const resetActivity = () => {
      lastActivityRef.current = Date.now();
    };

    window.addEventListener("mousemove", resetActivity);
    window.addEventListener("keydown", resetActivity);
    window.addEventListener("click", resetActivity);
    window.addEventListener("scroll", resetActivity);
    window.addEventListener("touchstart", resetActivity);

    const interval = setInterval(() => {
      const inactiveSecs = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, 1800 - inactiveSecs);
      setSessionTimeLeft(remaining);

      if (remaining <= 0) {
        clearInterval(interval);
        signOut(auth);
        alert("Sua sessão expirou devido a 30 minutos de inatividade para sua segurança. Por favor, faça login novamente.");
      }
    }, 1000);

    return () => {
      window.removeEventListener("mousemove", resetActivity);
      window.removeEventListener("keydown", resetActivity);
      window.removeEventListener("click", resetActivity);
      window.removeEventListener("scroll", resetActivity);
      window.removeEventListener("touchstart", resetActivity);
      clearInterval(interval);
    };
  }, [user, isPersistentAppSession]);

  // Always open in full screen when opened
  useEffect(() => {
    if (isOpen) {
      setIsFullScreen(true);
    }
  }, [isOpen]);

  // Watch Auth & Firestore Real-time Listeners
  useEffect(() => {
    let activeUnsubs: Array<() => void> = [];
    const clearActiveListeners = () => {
      activeUnsubs.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
      activeUnsubs = [];
    };

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      clearActiveListeners();

      if (currentUser) {
        setUser(currentUser);
        // Fetch or create profile in Firestore
        const userDocRef = doc(db, "users", currentUser.uid);
        const userSnap = await getDoc(userDocRef);
        
        let userRole: "client" | "admin" = "client";
        let uName = currentUser.displayName || "";
        let uPhone = "";
        let uAvatar = "";

        const ADMIN_EMAILS = [
          "contato@triangulofotoclub.com.br",
          "kakatdb@gmail.com"
        ];
        const userEmail = currentUser.email?.toLowerCase().trim() || "";
        const isAdminEmail = ADMIN_EMAILS.includes(userEmail);

        if (userSnap.exists()) {
          const uData = userSnap.data();
          userRole = isAdminEmail || uData.role === "admin" ? "admin" : "client";
          uName = uData.name || uName;
          uPhone = uData.phone || "";
          uAvatar = uData.avatarUrl || "";
        } else {
          userRole = isAdminEmail ? "admin" : "client";
          await setDoc(userDocRef, cleanFirestoreData({
            uid: currentUser.uid,
            email: currentUser.email,
            name: uName || (isAdminEmail ? "Administrador Triângulo" : "Criativo"),
            phone: uPhone,
            role: userRole,
            avatarUrl: "",
            createdAt: new Date().toISOString(),
          }));
        }

        setRole(userRole);
        setProfileName(uName || "Criativo");
        setProfilePhone(uPhone);
        setProfileAvatar(uAvatar);
        setActiveTab(userRole === "admin" ? "admin-bookings" : "bookings");
        if (userRole === "admin") {
          setIsFullScreen(true);
        }

        // Client Listeners
        if (userRole === "client") {
          const bQuery = query(
            collection(db, "bookings"),
            where("userId", "==", currentUser.uid)
          );
          const unsubBookings = onSnapshot(bQuery, (snap) => {
            const list: Booking[] = [];
            snap.forEach((doc) => {
              list.push({ id: doc.id, ...doc.data() } as Booking);
            });
            list.sort((a, b) => parseCreatedTime(b.createdAt, b.date, b.timeSlot) - parseCreatedTime(a.createdAt, a.date, a.timeSlot));
            setMyBookings(list);
          }, (error) => handleFirestoreError(error, OperationType.GET, "bookings"));

          const chatQuery = query(
            collection(db, "messages"),
            where("senderId", "in", [currentUser.uid, "admin"]),
            where("recipientId", "in", [currentUser.uid, "admin"])
          );
          const unsubChat = onSnapshot(chatQuery, (snap) => {
            const msgs: any[] = [];
            snap.forEach((doc) => msgs.push({ id: doc.id, ...doc.data() }));
            msgs.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
            setChatMessages(msgs);
            setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 200);
          }, (error) => handleFirestoreError(error, OperationType.GET, "messages"));

          activeUnsubs.push(unsubBookings, unsubChat);

          const myRefQuery = query(collection(db, "referrals"), where("referrerUid", "==", currentUser.uid));
          const unsubMyRefs = onSnapshot(myRefQuery, (snap) => {
            const refs: ReferralRecord[] = [];
            snap.forEach((d) => refs.push({ id: d.id, ...(d.data() as Omit<ReferralRecord, "id">) }));
            refs.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
            setMyReferrals(refs);
          }, () => {});

          const myRewQuery = query(collection(db, "reward_coupons"), where("userId", "==", currentUser.uid));
          const unsubMyRews = onSnapshot(myRewQuery, (snap) => {
            const rews: RewardCouponRecord[] = [];
            snap.forEach((d) => rews.push({ id: d.id, ...(d.data() as Omit<RewardCouponRecord, "id">) }));
            rews.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
            setMyRewardCoupons(rews);
          }, () => {});

          activeUnsubs.push(unsubMyRefs, unsubMyRews);
        } else {
          // Admin Listeners
          // 1. All Bookings
          const allBQuery = collection(db, "bookings");
          const unsubAllBookings = onSnapshot(allBQuery, (snap) => {
            const list: Booking[] = [];
            snap.forEach((doc) => list.push({ id: doc.id, ...doc.data() } as Booking));
            list.sort((a, b) => parseCreatedTime(b.createdAt, b.date, b.timeSlot) - parseCreatedTime(a.createdAt, a.date, a.timeSlot));
            setAllBookings(list);
          }, (error) => handleFirestoreError(error, OperationType.GET, "bookings"));

          // 2. All Users
          const allUsersQuery = collection(db, "users");
          const unsubUsers = onSnapshot(allUsersQuery, (snap) => {
            const usersArr: any[] = [];
            snap.forEach((doc) => usersArr.push({ id: doc.id, ...doc.data() }));
            setUsersList(usersArr);
            setAdminMessagesUsers(usersArr.filter(u => u.role !== "admin"));
          }, (error) => handleFirestoreError(error, OperationType.GET, "users"));

          // 3. Testimonials
          const unsubTestimonials = onSnapshot(collection(db, "testimonials"), (snap) => {
            const tList: any[] = [];
            snap.forEach((doc) => tList.push({ id: doc.id, ...doc.data() }));
            setTestimonialsList(tList);
          }, (error) => handleFirestoreError(error, OperationType.GET, "testimonials"));

          // 4. Spaces
          const unsubSpaces = onSnapshot(collection(db, "spaces"), (snap) => {
            const sList: any[] = [];
            snap.forEach((doc) => sList.push({ id: doc.id, ...doc.data() }));
            setSpacesList(sList);
          }, (error) => handleFirestoreError(error, OperationType.GET, "spaces"));

          // 5. Cowork Plans
          const unsubPlans = onSnapshot(collection(db, "cowork_plans"), (snap) => {
            const pList: CoworkPlan[] = [];
            let idx = 0;
            snap.forEach((d) => pList.push(normalizeCoworkPlan({ id: d.id, ...d.data() }, idx++)));
            setPlansList(sortCoworkPlans(pList));
          }, (error) => handleFirestoreError(error, OperationType.GET, "cowork_plans"));

          // 6. Hero Settings
          const unsubHero = onSnapshot(doc(db, "site_settings", "hero"), (snap) => {
            if (snap.exists()) {
              const hData = snap.data();
              let photosList: Array<{ url: string; mobileUrl?: string; caption?: string; webpSizeKb?: number }> = [];

              if (Array.isArray(hData.heroPhotos) && hData.heroPhotos.length > 0) {
                photosList = hData.heroPhotos.slice(0, 10).map((p: any) => ({
                  url: typeof p === "string" ? p : p.url,
                  mobileUrl: typeof p === "string" ? p : (p.mobileUrl || p.url),
                  caption: typeof p === "string" ? "Estúdio Triângulo" : (p.caption || "Estúdio Triângulo"),
                  webpSizeKb: typeof p === "object" ? p.webpSizeKb : undefined
                }));
              } else if (hData.bgImage) {
                photosList = [{
                  url: hData.bgImage,
                  mobileUrl: hData.bgImageMobile || hData.bgImage,
                  caption: "Estúdio Triângulo"
                }];
              }

              setHeroSettings({
                title1: hData.title1 || "ESTÚDIO TRIÂNGULO",
                title2: hData.title2 || "FOTOCLUB",
                badge: hData.badge || "Espaço Criativo Premium",
                description: hData.description || "",
                bgImage: hData.bgImage || "",
                heroPhotos: photosList.length > 0 ? photosList : [
                  {
                    url: "https://triangulofotoclub.com.br/locacao/estudio/03-Fundo_Infinito_ciclorama.webp",
                    mobileUrl: "https://triangulofotoclub.com.br/locacao/estudio/03-Fundo_Infinito_ciclorama.webp",
                    caption: "Ciclorama em U - Estúdio Triângulo"
                  }
                ],
                btnPrimary: hData.btnPrimary || "RESERVAR HORÁRIO",
                btnSecondary: hData.btnSecondary || "Conhecer Estúdios"
              });
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/hero"));

          // 6b. Concept & Location Videos Settings
          const unsubConcept = onSnapshot(doc(db, "site_settings", "concept"), (snap) => {
            if (snap.exists()) {
              const cData = snap.data();
              let vUrls: string[] = [];
              if (Array.isArray(cData.videoUrls) && cData.videoUrls.length > 0) {
                vUrls = cData.videoUrls.filter((u: any) => typeof u === "string" && u.trim().length > 0);
              } else if (cData.videoUrl && typeof cData.videoUrl === "string" && cData.videoUrl.trim().length > 0) {
                vUrls = [cData.videoUrl.trim()];
              }

              if (vUrls.length === 0) {
                vUrls = ["https://www.youtube.com/embed/wjVz3E63tSM?autoplay=1&mute=1&loop=1&playlist=wjVz3E63tSM&controls=1"];
              }

              setConceptSettings({
                badge: cData.badge || "Sobre Nós",
                title: cData.title || "Nossa Base",
                description: cData.description || "Escolhemos o triângulo para representar o nosso fotoclube...",
                videoUrls: vUrls,
                pillar1Title: cData.pillar1Title || "Equipamento",
                pillar1Desc: cData.pillar1Desc || "Flashes Profoto de alto rendimento...",
                pillar2Title: cData.pillar2Title || "Ambiente",
                pillar2Desc: cData.pillar2Desc || "Estúdios com arquitetura inteligente...",
                pillar3Title: cData.pillar3Title || "Conexão",
                pillar3Desc: cData.pillar3Desc || "Muito mais que um espaço físico...",
                isoTitle: cData.isoTitle || "ISO",
                isoDesc: cData.isoDesc || "Representa a capacidade do sensor do clube...",
                diafragmaTitle: cData.diafragmaTitle || "Diafragma",
                diafragmaDesc: cData.diafragmaDesc || "Define a profundidade de campo...",
                obturadorTitle: cData.obturadorTitle || "Obturador",
                obturadorDesc: cData.obturadorDesc || "Modula a passagem temporal de luz..."
              });
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/concept"));

          // 6c. Space Settings & Gallery Photos
          const unsubSpaceSettings = onSnapshot(doc(db, "site_settings", "spaces"), (snap) => {
            if (snap.exists()) {
              const sData = snap.data();
              setSpaceSettings((prev) => ({
                ...prev,
                headerBadge: sData.headerBadge || prev.headerBadge,
                headerDesc: sData.headerDesc || prev.headerDesc,
                name: sData.name || prev.name,
                subtitle: sData.subtitle || prev.subtitle,
                description: sData.description || prev.description,
                hourlyRate: typeof sData.hourlyRate === "number" ? sData.hourlyRate : prev.hourlyRate,
                halfDayRate: typeof sData.halfDayRate === "number" ? sData.halfDayRate : prev.halfDayRate,
                fullDayRate: typeof sData.fullDayRate === "number" ? sData.fullDayRate : prev.fullDayRate,
                capacity: typeof sData.capacity === "number" ? sData.capacity : prev.capacity,
                area: sData.area || prev.area,
                features: Array.isArray(sData.features) && sData.features.length > 0 ? sData.features : prev.features,
                manualUrl: sData.manualUrl || prev.manualUrl,
                manualTitle: sData.manualTitle || prev.manualTitle,
                manualDesc: sData.manualDesc || prev.manualDesc,
                assistanceTitle: sData.assistanceTitle || prev.assistanceTitle,
                assistanceDesc: sData.assistanceDesc || prev.assistanceDesc
              }));
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/spaces"));

          const unsubSpaceGallery = onSnapshot(doc(db, "site_settings", "spaces_gallery"), (snap) => {
            if (snap.exists()) {
              const gData = snap.data();
              if (Array.isArray(gData.photos) && gData.photos.length > 0) {
                setSpacePhotos(gData.photos);
              }
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/spaces_gallery"));

          // Marketing & Integrations Settings
          const unsubIntegrations = onSnapshot(doc(db, "site_settings", "integrations"), (snap) => {
            if (snap.exists()) {
              const mData = snap.data() as MarketingSettings;
              setMarketingSettings((prev) => ({
                ...prev,
                ...mData
              }));
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/integrations"));

          // SEO & AI Search Engine Settings
          const unsubSeo = onSnapshot(doc(db, "site_settings", "seo"), (snap) => {
            if (snap.exists()) {
              const sData = snap.data() as Partial<SeoSettings>;
              setSeoSettings((prev) => ({
                ...prev,
                ...sData
              }));
              if (sData.title) {
                document.title = sData.title;
              }
              if (sData.metaDescription) {
                const metaDesc = document.querySelector('meta[name="description"]');
                if (metaDesc) metaDesc.setAttribute("content", sData.metaDescription);
              }
              if (sData.keywords) {
                const metaKw = document.querySelector('meta[name="keywords"]');
                if (metaKw) metaKw.setAttribute("content", sData.keywords);
              }
            }
          }, (error) => handleFirestoreError(error, OperationType.GET, "site_settings/seo"));

          // 7. Security & Activity Logs are subscribed lazily in a dedicated useEffect
          // ONLY when activeTab === "admin-logs" with limit(50) to protect daily Firestore read quota.

          fetchBackupList();

          const unsubAllRefs = onSnapshot(collection(db, "referrals"), (snap) => {
            const refs: ReferralRecord[] = [];
            snap.forEach((d) => refs.push({ id: d.id, ...(d.data() as Omit<ReferralRecord, "id">) }));
            refs.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
            setAllReferrals(refs);
          }, () => {});

          const unsubAllRews = onSnapshot(collection(db, "reward_coupons"), (snap) => {
            const rews: RewardCouponRecord[] = [];
            snap.forEach((d) => rews.push({ id: d.id, ...(d.data() as Omit<RewardCouponRecord, "id">) }));
            rews.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
            setAllRewardCoupons(rews);
          }, () => {});

          const unsubBlocks = onSnapshot(collection(db, "booked_slots"), (snap) => {
            const blocks: Array<{ id: string; date: string; timeSlot: string; status?: string }> = [];
            snap.forEach((d) => {
              const data = d.data() as any;
              if (d.id.startsWith("BLOCK_") || data.status === "Bloqueado") {
                blocks.push({ id: d.id, date: data.date || "", timeSlot: data.timeSlot || "", status: data.status });
              }
            });
            blocks.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
            setManualBlocks(blocks);
          }, () => {});

          activeUnsubs.push(
            unsubAllBookings,
            unsubUsers,
            unsubTestimonials,
            unsubSpaces,
            unsubPlans,
            unsubHero,
            unsubConcept,
            unsubSpaceSettings,
            unsubSpaceGallery,
            unsubIntegrations,
            unsubSeo,
            unsubAllRefs,
            unsubAllRews,
            unsubBlocks
          );
        }
      } else {
        setUser(null);
        setRole("client");
        setMyBookings([]);
        setAllBookings([]);
        setChatMessages([]);
      }
      setLoading(false);
    });

    return () => {
      clearActiveListeners();
      unsubscribe();
    };
  }, []);

  // Lazy Admin Logs Subscriptions (only when admin opens "Segurança & Backups", capped to 50 recent entries)
  useEffect(() => {
    if (!isOpen || role !== "admin" || activeTab !== "admin-logs") return;

    const secQuery = query(collection(db, "security_logs"), orderBy("timestamp", "desc"), limit(50));
    const unsubSec = onSnapshot(secQuery, (snap) => {
      const list: SecurityLog[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as SecurityLog));
      setSecurityLogs(list);
    }, (error) => handleFirestoreError(error, OperationType.GET, "security_logs"));

    const actQuery = query(collection(db, "activity_logs"), orderBy("timestamp", "desc"), limit(50));
    const unsubAct = onSnapshot(actQuery, (snap) => {
      const list: ActivityLog[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as ActivityLog));
      setActivityLogs(list);
    }, (error) => handleFirestoreError(error, OperationType.GET, "activity_logs"));

    const behQuery = query(collection(db, "behavior_logs"), orderBy("timestamp", "desc"), limit(50));
    const unsubBeh = onSnapshot(behQuery, (snap) => {
      const list: BehaviorLog[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as BehaviorLog));
      setBehaviorLogs(list);
    }, (error) => handleFirestoreError(error, OperationType.GET, "behavior_logs"));

    const vitQuery = query(collection(db, "vitals_logs"), orderBy("timestamp", "desc"), limit(50));
    const unsubVit = onSnapshot(vitQuery, (snap) => {
      const list: VitalMetricLog[] = [];
      snap.forEach((d) => list.push({ id: docId(d), ...d.data() } as VitalMetricLog));
      setVitalsLogs(list);
    }, (error) => handleFirestoreError(error, OperationType.GET, "vitals_logs"));

    function docId(d: { id: string }) {
      return d.id;
    }

    return () => {
      unsubSec();
      unsubAct();
      unsubBeh();
      unsubVit();
    };
  }, [isOpen, role, activeTab]);

  // Admin Selected Chat
  useEffect(() => {
    if (!adminSelectedUserId || role !== "admin") return;

    const adminChatQuery = query(
      collection(db, "messages"),
      where("senderId", "in", [adminSelectedUserId, "admin"]),
      where("recipientId", "in", [adminSelectedUserId, "admin"])
    );

    const unsubAdminChat = onSnapshot(adminChatQuery, (snap) => {
      const msgs: any[] = [];
      snap.forEach((doc) => msgs.push({ id: doc.id, ...doc.data() }));
      msgs.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
      setAdminChatMessages(msgs);
      setTimeout(() => adminChatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 200);
    });

    return () => unsubAdminChat();
  }, [adminSelectedUserId, role]);

  // Sync deep-linked initialTab (e.g., from iPhone Push Notification click /admin?tab=admin-chat)
  useEffect(() => {
    if (role === "admin" && initialTab) {
      setActiveTab(initialTab);
      if (initialTab === "admin-bookings") setBookingsSubTab("bookings");
      if (initialTab === "admin-analytics") setBookingsSubTab("analytics");
    }
  }, [role, initialTab]);

  // Load public studio media (photos/videos) & branding for both Clients and Admins when panel opens
  useEffect(() => {
    if (!isOpen) return;
    const unsubBrand = onSnapshot(doc(db, "site_settings", "branding"), (snap) => {
      if (snap.exists()) {
        const d = snap.data() as Partial<BrandingSettings>;
        setBrandingSettings({
          logoUrl: d.logoUrl || DEFAULT_BRANDING.logoUrl,
          contractLogoUrl: d.contractLogoUrl || d.logoUrl || DEFAULT_BRANDING.contractLogoUrl,
          faviconUrl: d.faviconUrl || DEFAULT_BRANDING.faviconUrl,
        });
      }
    });
    const unsubPubGallery = onSnapshot(doc(db, "site_settings", "spaces_gallery"), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        if (Array.isArray(d.photos) && d.photos.length > 0) {
          setSpacePhotos(d.photos);
        }
      }
    });
    const unsubPubConcept = onSnapshot(doc(db, "site_settings", "concept"), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        if (Array.isArray(d.videoUrls) && d.videoUrls.length > 0) {
          setConceptSettings((prev: any) => ({ ...prev, videoUrls: d.videoUrls }));
        }
      }
    });
    const unsubCoupons = onSnapshot(doc(db, "site_settings", "coupons"), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        if (Array.isArray(d.items)) {
          setCouponsList(d.items);
        }
      }
    });
    const unsubCredits = onSnapshot(doc(db, "site_settings", "client_credits"), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        if (Array.isArray(d.items)) {
          setClientCredits(d.items);
        }
      }
    }, () => {});
    const unsubInspections = onSnapshot(doc(db, "site_settings", "booking_inspections"), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        if (d.records && typeof d.records === "object") {
          setBookingInspections(d.records);
        }
      }
    }, () => {});
    return () => {
      unsubBrand();
      unsubPubGallery();
      unsubPubConcept();
      unsubCoupons();
      unsubCredits();
      unsubInspections();
    };
  }, [isOpen]);

  const persistCoupons = async (updated: CouponItem[], msg: string) => {
    setCouponsList(updated);
    try {
      await setDoc(doc(db, "site_settings", "coupons"), cleanFirestoreData({
        items: updated,
        updatedAt: new Date().toISOString(),
      }), { merge: true });
      setCouponSaveMsg(msg);
      setTimeout(() => setCouponSaveMsg(""), 3000);
    } catch (err: any) {
      alert("Erro ao salvar cupons: " + err.message);
    }
  };

  const handleCreateReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanFriendEmail = friendEmailInput.trim().toLowerCase();
    const myEmail = (user.email || "").trim().toLowerCase();
    if (!cleanFriendEmail || !cleanFriendEmail.includes("@")) {
      setReferralMsg("❌ Informe um e-mail válido do seu amigo.");
      return;
    }
    if (cleanFriendEmail === myEmail) {
      setReferralMsg("❌ Você não pode indicar o seu próprio e-mail.");
      return;
    }
    if (myReferrals.some((r) => r.friendEmail === cleanFriendEmail)) {
      setReferralMsg("⚠️ Você já indicou este e-mail anteriormente.");
      return;
    }
    setReferralSubmitting(true);
    setReferralMsg("");
    try {
      const refId = `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, "referrals", refId), cleanFirestoreData({
        referrerUid: user.uid,
        referrerEmail: myEmail,
        referrerName: profileName || user.displayName || myEmail,
        friendEmail: cleanFriendEmail,
        friendName: friendNameInput.trim() || "",
        status: "pending",
        createdAt: new Date().toISOString(),
      }));

      // Notify admin via email
      try {
        const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
        await fetch("/api/promotions/notify-referral", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            referrerName: profileName || user.displayName || myEmail,
            friendEmail: cleanFriendEmail,
            friendName: friendNameInput.trim(),
          }),
        });
      } catch {}

      setFriendEmailInput("");
      setFriendNameInput("");
      setReferralMsg(`✅ Indicação registrada para ${cleanFriendEmail}! Assim que seu amigo fizer a 1ª reserva, você ganha 1h grátis!`);
    } catch (err: any) {
      setReferralMsg("❌ Erro ao registrar indicação: " + err.message);
    } finally {
      setReferralSubmitting(false);
    }
  };

  const handleExportBookingsCsv = (rows: Booking[]) => {
    const escapeCsv = (val: unknown) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const header = [
      "Código",
      "Data Agendada",
      "Horário",
      "Horas",
      "Cliente",
      "E-mail",
      "Telefone",
      "Espaço",
      "Valor Total (R$)",
      "Sinal Pago",
      "Status",
      "Criado Em",
    ];
    const lines = [
      header.map(escapeCsv).join(";"),
      ...rows.map((b) =>
        [
          b.id,
          formatBookingDateBr(b.date),
          b.timeSlot || "",
          b.durationHours || 0,
          b.clientName || "",
          b.clientEmail || "",
          b.clientPhone || "",
          b.spaceName || "",
          (b.totalPrice || 0).toFixed(2).replace(".", ","),
          b.depositPaid ? "Sim" : "Não",
          b.status || "",
          b.createdAt || "",
        ]
          .map(escapeCsv)
          .join(";")
      ),
    ];
    const csvContent = "\uFEFF" + lines.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `locacoes_triangulo_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleCreateManualBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockDate || !blockStart || !blockEnd) return;
    try {
      const id = `BLOCK_${Date.now()}`;
      await setDoc(doc(db, "booked_slots", id), cleanFirestoreData({
        bookingId: id,
        date: blockDate,
        timeSlot: `${blockStart} às ${blockEnd}`,
        spaceId: "prisma",
        status: "Bloqueado",
        createdAt: new Date().toISOString(),
      }));
      setBlockMsg(`✅ Horário ${formatBookingDateBr(blockDate)} (${blockStart} às ${blockEnd}) bloqueado na agenda!`);
      showPanelToast(`Horário ${formatBookingDateBr(blockDate)} (${blockStart} às ${blockEnd}) bloqueado na agenda.`, "success");
      setBlockDate("");
      setTimeout(() => setBlockMsg(""), 4000);
    } catch (err: any) {
      showPanelToast("Erro ao bloquear horário: " + err.message, "error");
    }
  };

  const handleRemoveManualBlock = async (blockId: string) => {
    try {
      await deleteDoc(doc(db, "booked_slots", blockId));
      showPanelToast("Bloqueio removido da agenda.", "info");
    } catch (err: any) {
      showPanelToast("Erro ao remover bloqueio: " + err.message, "error");
    }
  };

  const handleAdminIssueRewardCoupon = async (params: {
    userId: string;
    userEmail: string;
    userName: string;
    source: "referral" | "loyalty_10h";
    referralId?: string;
    friendEmail?: string;
    milestoneHours?: number;
    silent?: boolean;
  }) => {
    const cleanUserEmail = (params.userEmail || "").trim().toLowerCase();
    const code = generateRewardCode(params.source === "referral" ? "INDICA" : "FID10H");
    const label = params.source === "referral"
      ? `1h Grátis — Indique e Ganhe (${params.friendEmail || "amigo"})`
      : `1h Grátis — Fidelidade ${params.milestoneHours || 10}h`;
    const nowIso = new Date().toISOString();

    // 1. Try writing to reward_coupons (non-fatal if new firestore.rules aren't deployed yet)
    try {
      await setDoc(doc(db, "reward_coupons", code), cleanFirestoreData({
        id: code,
        code,
        userId: params.userId || cleanUserEmail || "guest",
        userEmail: cleanUserEmail || "contato@triangulofotoclub.com.br",
        userName: params.userName || "Cliente",
        source: params.source,
        value: 100,
        label,
        active: true,
        used: false,
        friendEmail: params.friendEmail,
        milestoneHours: params.milestoneHours,
        createdAt: nowIso,
      }));
    } catch (rewardColErr: any) {
      console.warn("reward_coupons write deferred (using site_settings/coupons fallback):", rewardColErr?.message);
    }

    // 2. If referral, mark as rewarded
    if (params.referralId) {
      try {
        await updateDoc(doc(db, "referrals", params.referralId), cleanFirestoreData({
          status: "rewarded",
          rewardCouponCode: code,
          rewardedAt: nowIso,
        }));
      } catch (refErr: any) {
        console.warn("referrals status update deferred:", refErr?.message);
      }
    }

    // 3. Always persist to site_settings/coupons (works immediately in simulator & client panel)
    try {
      const nextCoupons: CouponItem[] = [
        {
          code,
          type: "fixed",
          value: 100,
          label: `${label} (${params.userName || cleanUserEmail})`,
          active: true,
          userId: params.userId || cleanUserEmail,
          userEmail: cleanUserEmail,
          source: params.source,
          milestoneHours: params.milestoneHours,
          friendEmail: params.friendEmail,
        },
        ...couponsList.filter((c) => c.code !== code),
      ];
      await setDoc(doc(db, "site_settings", "coupons"), cleanFirestoreData({
        items: nextCoupons,
        updatedAt: nowIso,
      }), { merge: true });
      setCouponsList(nextCoupons);
      if (!params.silent) {
        setCouponSaveMsg(`✅ Cupom de 1h Grátis (${code}) liberado para ${params.userName || cleanUserEmail}!`);
        showPanelToast(`Cupom 1h Grátis (${code}) liberado para ${params.userName || cleanUserEmail}.`, "success");
        setTimeout(() => setCouponSaveMsg(""), 5000);
      }
    } catch (err: any) {
      if (!params.silent) {
        const msg = String(err?.message || err);
        if (msg.toLowerCase().includes("quota")) {
          showPanelToast("Cota diária gratuita do Firestore excedida hoje. Tente após o reset diário.", "error");
        } else {
          showPanelToast("Erro ao salvar cupom: " + msg, "error");
        }
      }
      return;
    }

    // 4. Send automated reward email to client + admin
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      await fetch("/api/promotions/reward-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          userEmail: cleanUserEmail,
          userName: params.userName,
          couponCode: code,
          source: params.source,
          friendEmail: params.friendEmail,
          milestoneHours: params.milestoneHours,
        }),
      });
    } catch {}
  };

  // Automatic 10h Loyalty Release: whenever Admin loads bookings and a client has reached 10h/20h/30h without a coupon yet, auto-issue it!
  useEffect(() => {
    if (!isOpen || role !== "admin" || allBookings.length === 0) return;

    const byClient: Record<string, { userId: string; email: string; name: string; bookings: Booking[] }> = {};
    allBookings.forEach((b) => {
      const key = (b.clientEmail || b.userId || "").toLowerCase().trim();
      if (!key) return;
      if (!byClient[key]) {
        byClient[key] = { userId: b.userId || key, email: (b.clientEmail || "").toLowerCase().trim(), name: b.clientName || key, bookings: [] };
      }
      byClient[key].bookings.push(b);
    });

    Object.values(byClient).forEach((c) => {
      const prog = computeLoyaltyProgress(c.bookings);
      if (prog.earnedCycles <= 0 || !c.email) return;

      const issuedFromRewards = allRewardCoupons.filter(
        (rc) => rc.source === "loyalty_10h" && (rc.userId === c.userId || rc.userEmail.toLowerCase() === c.email)
      ).length;
      const issuedFromGlobal = couponsList.filter(
        (gc) => gc.source === "loyalty_10h" && (gc.userId === c.userId || (gc.userEmail || "").toLowerCase() === c.email)
      ).length;
      const issuedCount = Math.max(issuedFromRewards, issuedFromGlobal);

      if (prog.earnedCycles > issuedCount) {
        const nextMilestone = (issuedCount + 1) * 10;
        const guardKey = `${c.email}_${nextMilestone}`;
        if (!autoIssuedMilestonesRef.current.has(guardKey)) {
          autoIssuedMilestonesRef.current.add(guardKey);
          handleAdminIssueRewardCoupon({
            userId: c.userId,
            userEmail: c.email,
            userName: c.name,
            source: "loyalty_10h",
            milestoneHours: nextMilestone,
            silent: true,
          });
        }
      }
    });
  }, [isOpen, role, allBookings, allRewardCoupons, couponsList]);

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrandingSaveMsg("");
    try {
      await setDoc(doc(db, "site_settings", "branding"), cleanFirestoreData({
        ...brandingSettings,
        updatedAt: new Date().toISOString(),
      }), { merge: true });
      applyFaviconToDocument(brandingSettings.faviconUrl, brandingSettings.appleTouchIconUrl);
      logActivityEvent("settings_updated", user?.email, "Logo e Favicon do site atualizados.");
      setBrandingSaveMsg("✅ Logo e Favicon salvos e aplicados em todo o site!");
      setTimeout(() => setBrandingSaveMsg(""), 4000);
    } catch (err: any) {
      alert("Erro ao salvar logo/favicon: " + err.message);
    }
  };

  const handleDownloadSinglePhoto = async (url: string, index: number, caption?: string) => {
    try {
      const resp = await fetch(url);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeName = (caption || `foto-${index + 1}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40);
      a.href = blobUrl;
      a.download = `triangulo-estudio-${index + 1}-${safeName || "foto"}.webp`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleDownloadAllPhotos = async () => {
    setDownloadingAllPhotos(true);
    try {
      for (let i = 0; i < spacePhotos.length; i++) {
        const p = spacePhotos[i];
        await handleDownloadSinglePhoto(p.url, i, p.caption);
        await new Promise((r) => setTimeout(r, 220));
      }
    } finally {
      setDownloadingAllPhotos(false);
    }
  };

  // Load simulator settings
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const settingsRef = doc(db, "settings", "simulator");
        const snap = await getDoc(settingsRef);
        if (snap.exists()) {
          const data = snap.data();
          setSimulatorHourly(data.hourlyRate || 100);
          setSimulatorHalfDay(data.halfDayRate || 350);
          setSimulatorFullDay(data.fullDayRate || 700);
          setInfinitePayHandle(data.infinitePayHandle || "daluz_jef");
          setEquipments(data.equipments || []);
        }
      } catch (e) {
        console.error("Error loading simulator settings:", e);
      }
    };
    if (isOpen) loadSettings();
  }, [isOpen]);

  // Pre-selected payment trigger
  useEffect(() => {
    if (initialBookingToPay) {
      setBookingToPay(initialBookingToPay);
      setPaymentStep("method");
      setActiveTab("bookings");
    }
  }, [initialBookingToPay]);

  // Submit Testimonial (Client)
  const handleSubmitTestimonial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testimonialQuote.trim()) return;
    
    if (isSuspiciousInput(testimonialQuote) || isSuspiciousInput(testimonialRole)) {
      alert("Entrada de depoimento com formato inválido. Remova caracteres ou scripts suspeitos.");
      return;
    }

    setTestimonialLoading(true);
    setTestimonialSuccess("");

    try {
      const cleanQuote = sanitizeText(testimonialQuote, 800);
      const cleanRole = sanitizeText(testimonialRole, 100) || "Diretor de Fotografia";
      const cleanName = sanitizeText(profileName, 100) || "Fotógrafo Parceiro";

      await addDoc(collection(db, "testimonials"), cleanFirestoreData({
        name: cleanName,
        role: cleanRole,
        quote: cleanQuote,
        rating: testimonialRating,
        avatarUrl: profileAvatar || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=200",
        createdAt: new Date().toISOString(),
        userId: user?.uid || "anonymous"
      }));

      setTestimonialSuccess("Depoimento enviado com sucesso! Já está visível na página principal.");
      setTestimonialQuote("");
      setTestimonialRole("");
    } catch (err) {
      console.error("Error saving testimonial:", err);
    } finally {
      setTestimonialLoading(false);
    }
  };

  // Admin Save Hero Banner CMS
  const handleHeroBannerFilesSelected = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    const currentCount = heroSettings.heroPhotos.length;
    if (currentCount >= 10) {
      alert("Limite de 10 fotos no carrossel Hero atingido. Remova alguma foto antes de adicionar novas.");
      return;
    }

    setIsUploadingHeroBanner(true);
    try {
      const newItems: Array<{ url: string; mobileUrl: string; caption: string; webpSizeKb: number }> = [];
      const remainingSlots = 10 - currentCount;
      const processCount = Math.min(files.length, remainingSlots);

      for (let i = 0; i < processCount; i++) {
        const file = files[i];
        if (!file.type.startsWith("image/")) continue;
        const photoUrl = await uploadOrProcessPhoto(file, 1600, 0.82);
        const caption = file.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ") || "Estúdio Triângulo";
        newItems.push({
          url: photoUrl,
          mobileUrl: photoUrl,
          caption,
          webpSizeKb: 35
        });
      }

      if (newItems.length > 0) {
        setHeroSettings((prev) => {
          const updatedPhotos = [...prev.heroPhotos, ...newItems].slice(0, 10);
          return {
            ...prev,
            heroPhotos: updatedPhotos,
            bgImage: updatedPhotos[0]?.url || prev.bgImage
          };
        });
        setHeroSaveSuccess(`✅ ${newItems.length} foto(s) convertida(s) para WebP e adicionada(s) ao carrossel Hero! Clique em "Salvar Alterações do Banner Hero" para publicar no site.`);
        setTimeout(() => setHeroSaveSuccess(""), 6000);
      }
    } catch (err) {
      console.error("Error processing hero banner photos:", err);
      alert("Erro ao converter e processar imagem do banner Hero.");
    } finally {
      setIsUploadingHeroBanner(false);
    }
  };

  const handleRemoveHeroPhoto = (index: number) => {
    if (heroSettings.heroPhotos.length <= 1) {
      alert("O carrossel deve conter pelo menos 1 foto.");
      return;
    }
    setHeroSettings((prev) => {
      const updated = prev.heroPhotos.filter((_, i) => i !== index);
      return {
        ...prev,
        heroPhotos: updated,
        bgImage: updated[0]?.url || prev.bgImage
      };
    });
  };

  const handleMoveHeroPhoto = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= heroSettings.heroPhotos.length) return;

    setHeroSettings((prev) => {
      const updated = [...prev.heroPhotos];
      const temp = updated[index];
      updated[index] = updated[targetIndex];
      updated[targetIndex] = temp;
      return {
        ...prev,
        heroPhotos: updated,
        bgImage: updated[0]?.url || prev.bgImage
      };
    });
  };

  const handleSaveHeroSettings = async () => {
    setHeroSaveSuccess("");
    try {
      const firstPhoto = heroSettings.heroPhotos[0]?.url || heroSettings.bgImage;
      const dataToSave = {
        ...heroSettings,
        bgImage: firstPhoto,
        heroPhotos: heroSettings.heroPhotos.slice(0, 10),
        updatedAt: new Date().toISOString()
      };
      await setDoc(doc(db, "site_settings", "hero"), cleanFirestoreData(dataToSave));
      setHeroSaveSuccess("Banner Hero & Carrossel atualizados com sucesso no site!");
      logActivityEvent('settings_updated', profileName, "Atualizou as configurações e fotos do Banner Hero");
      setTimeout(() => setHeroSaveSuccess(""), 4000);
    } catch (err) {
      console.error("Error saving hero settings:", err);
      alert("Erro ao salvar banner Hero: " + (err as any)?.message);
    }
  };

  // Admin Save Concept & Location Videos CMS
  const handleSaveConceptSettings = async () => {
    setConceptSaveSuccess("");
    try {
      const formattedUrls = conceptSettings.videoUrls
        .map(url => formatVideoEmbedUrl(url))
        .filter(url => url.trim().length > 0)
        .slice(0, 5); // Max 5 videos

      const finalUrls = formattedUrls.length > 0 ? formattedUrls : ["https://www.youtube.com/embed/wjVz3E63tSM?autoplay=1&mute=1&loop=1&playlist=wjVz3E63tSM&controls=1"];

      const dataToSave = {
        ...conceptSettings,
        videoUrls: finalUrls,
        videoUrl: finalUrls[0], // for backward compatibility
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, "site_settings", "concept"), cleanFirestoreData(dataToSave), { merge: true });
      setConceptSaveSuccess("Seção Conceito & Vídeos da Locação salvos com sucesso!");
      logActivityEvent('settings_updated', profileName, "Atualizou as configurações do Conceito e Vídeos de Locação");
      setTimeout(() => setConceptSaveSuccess(""), 4000);
    } catch (err: any) {
      console.error("Error saving concept settings:", err);
      alert("Erro ao salvar seção Conceito: " + err.message);
    }
  };

  const handleAddVideoUrlField = () => {
    if (conceptSettings.videoUrls.length >= 5) {
      alert("O limite máximo é de 5 vídeos da locação.");
      return;
    }
    setConceptSettings(prev => ({
      ...prev,
      videoUrls: [...prev.videoUrls, ""]
    }));
  };

  const handleRemoveVideoUrlField = (index: number) => {
    if (conceptSettings.videoUrls.length <= 1) {
      alert("É necessário ter pelo menos 1 vídeo cadastrado.");
      return;
    }
    setConceptSettings(prev => ({
      ...prev,
      videoUrls: prev.videoUrls.filter((_, i) => i !== index)
    }));
  };

  const handleUpdateVideoUrlField = (index: number, value: string) => {
    setConceptSettings(prev => {
      const updated = [...prev.videoUrls];
      updated[index] = value;
      return { ...prev, videoUrls: updated };
    });
  };

  // Handlers for "Nosso Espaço" CMS
  const handleSaveSpaceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpaceSaveMsg("");
    try {
      await setDoc(doc(db, "site_settings", "spaces"), cleanFirestoreData(spaceSettings), { merge: true });
      setSpaceSaveMsg("Informações do Estúdio salvas com sucesso!");
      logActivityEvent('settings_updated', profileName, "Atualizou as informações principais da seção Nosso Espaço");
      setTimeout(() => setSpaceSaveMsg(""), 4000);
    } catch (err: any) {
      console.error("Error saving space settings:", err);
      setSpaceSaveMsg("Erro ao salvar informações do estúdio.");
    }
  };

  const sanitizePhotoList = (list: any): Array<{ url: string; caption: string }> => {
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p && typeof p === "object" && typeof p.url === "string")
      .map((p) => ({
        url: String(p.url || "").trim(),
        caption: String(p.caption || "").trim()
      }));
  };

  const handleSaveSpaceGallery = async (photosToSave?: unknown) => {
    setGallerySaveMsg("");
    // Strictly verify if photosToSave is an Array, never pass SyntheticEvent or other objects
    const sourceList = Array.isArray(photosToSave) ? photosToSave : spacePhotos;
    const sanitizedPhotos = sanitizePhotoList(sourceList);

    try {
      await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
        photos: sanitizedPhotos,
        updatedAt: new Date().toISOString()
      }));
      setGallerySaveMsg("✅ Galeria de fotos e carrossel salvos com sucesso!");
      logActivityEvent('settings_updated', profileName, "Atualizou a galeria de fotos do carrossel no Nosso Espaço");
      setTimeout(() => setGallerySaveMsg(""), 4000);
    } catch (err: any) {
      console.error("Error saving gallery photos:", err);
      setGallerySaveMsg("❌ Erro ao salvar fotos da galeria: " + (err?.message || "Falha de conexão"));
    }
  };

  const handleSubstitutePhoto = async (origIdx: number, file: File) => {
    if (!file) return;
    setSubstitutingPhotoIdx(origIdx);
    setPhotoSubstitutionSuccessIdx(null);
    setGallerySaveMsg("");
    try {
      const photoUrl = await uploadOrProcessPhoto(file);
      const updated = [...spacePhotos];
      updated[origIdx] = {
        ...updated[origIdx],
        url: photoUrl
      };
      setSpacePhotos(updated);

      // Auto-save immediately to Firestore so user never loses their changes when leaving
      const sanitizedUpdated = sanitizePhotoList(updated);
      await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
        photos: sanitizedUpdated,
        updatedAt: new Date().toISOString()
      }));

      setPhotoSubstitutionSuccessIdx(origIdx);
      setGallerySaveMsg(`✅ Foto #${origIdx + 1} substituída e salva com sucesso no site!`);
      logActivityEvent('settings_updated', profileName, `Substituiu a foto #${origIdx + 1} da galeria de fotos`);
      setTimeout(() => {
        setPhotoSubstitutionSuccessIdx(null);
        setGallerySaveMsg("");
      }, 4500);
    } catch (err: any) {
      console.error("Error substituting photo:", err);
      setGallerySaveMsg(`❌ Erro ao substituir foto: ${err?.message || "Falha ao salvar no banco de dados"}`);
    } finally {
      setSubstitutingPhotoIdx(null);
    }
  };

  const handlePhotoFilesSelected = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setIsUploadingPhoto(true);
    setGallerySaveMsg("");
    try {
      const newItems: Array<{ url: string; caption: string }> = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.type.startsWith("image/")) continue;
        const photoUrl = await uploadOrProcessPhoto(file);
        const defaultCaption = newPhotoCaption.trim() || file.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
        newItems.push({
          url: photoUrl,
          caption: defaultCaption
        });
      }
      if (newItems.length > 0) {
        const updated = [...newItems, ...spacePhotos];
        setSpacePhotos(updated);

        // Auto-save immediately to Firestore so photos are never lost
        const sanitizedUpdated = sanitizePhotoList(updated);
        await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
          photos: sanitizedUpdated,
          updatedAt: new Date().toISOString()
        }));

        setGallerySaveMsg(`✅ ${newItems.length} foto(s) anexada(s) e salvas com sucesso no carrossel!`);
        setTimeout(() => setGallerySaveMsg(""), 5000);
        setNewPhotoCaption("");
      }
    } catch (err: any) {
      console.error("Error processing image file upload:", err);
      alert("Erro ao processar arquivo de imagem: " + (err?.message || ""));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleRemovePhotoFromGallery = async (index: number) => {
    const updated = spacePhotos.filter((_, i) => i !== index);
    setSpacePhotos(updated);
    try {
      const sanitizedUpdated = sanitizePhotoList(updated);
      await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
        photos: sanitizedUpdated,
        updatedAt: new Date().toISOString()
      }));
      setGallerySaveMsg("Foto removida e galeria atualizada!");
      setTimeout(() => setGallerySaveMsg(""), 3000);
    } catch (e) {
      console.error("Error removing photo:", e);
    }
  };

  const handleMovePhoto = async (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= spacePhotos.length) return;
    const arr = [...spacePhotos];
    const temp = arr[index];
    arr[index] = arr[targetIdx];
    arr[targetIdx] = temp;
    setSpacePhotos(arr);
    try {
      const sanitizedArr = sanitizePhotoList(arr);
      await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
        photos: sanitizedArr,
        updatedAt: new Date().toISOString()
      }));
    } catch (e) {
      console.error("Error reordering photos:", e);
    }
  };

  const handleResetGalleryToDefault = async () => {
    if (window.confirm("Deseja restaurar a galeria para as 28 fotos originais do estúdio? Todas as fotos voltarão para os links oficiais de alta definição.")) {
      setSpacePhotos(DEFAULT_PRISMA_PHOTOS);
      try {
        await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
          photos: DEFAULT_PRISMA_PHOTOS,
          updatedAt: new Date().toISOString()
        }));
        setGallerySaveMsg("✅ Galeria restaurada com sucesso para as 28 fotos originais em alta definição!");
        setTimeout(() => setGallerySaveMsg(""), 5000);
      } catch (err: any) {
        console.error("Erro ao salvar restauração de galeria:", err);
        setGallerySaveMsg("❌ Erro ao salvar restauração: " + (err?.message || "Falha de conexão"));
      }
    }
  };

  const handleAddFeatureTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFeatureText.trim()) return;
    setSpaceSettings((prev) => ({
      ...prev,
      features: [...prev.features, newFeatureText.trim()]
    }));
    setNewFeatureText("");
  };

  const handleRemoveFeatureTag = (index: number) => {
    setSpaceSettings((prev) => ({
      ...prev,
      features: prev.features.filter((_, i) => i !== index)
    }));
  };

  // Admin Save Space (Nosso Espaço)
  const handleAddSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSpaceName) return;
    setSpaceSaveMsg("");
    try {
      const spaceId = "space-" + Date.now();
      await setDoc(doc(db, "spaces", spaceId), cleanFirestoreData({
        id: spaceId,
        name: sanitizeText(newSpaceName, 100),
        subtitle: sanitizeText(newSpaceSubtitle, 200),
        description: sanitizeText(newSpaceDesc, 1000),
        hourlyRate: Number(newSpaceHourly),
        halfDayRate: Number(newSpaceHalfDay),
        fullDayRate: Number(newSpaceFullDay),
        capacity: Number(newSpaceCapacity),
        area: sanitizeText(newSpaceArea, 20),
        features: newSpaceFeatures.split(",").map(s => sanitizeText(s, 100)).filter(Boolean)
      }));
      setSpaceSaveMsg("Espaço cadastrado com sucesso!");
      setNewSpaceName("");
      setNewSpaceSubtitle("");
      setNewSpaceDesc("");
    } catch (err) {
      console.error("Error adding space:", err);
    }
  };

  const handleDeleteSpace = async (spaceId: string) => {
    try {
      await deleteDoc(doc(db, "spaces", spaceId));
    } catch (err) {
      console.error("Error deleting space:", err);
    }
  };

  // Admin Cowork Plans Helpers (Seed Defaults, Create, Edit, Toggle Active/Featured, Delete)
  const effectiveAdminPlans: CoworkPlan[] = plansList.length > 0 ? plansList : DEFAULT_COWORK_PLANS;
  const isUsingFallbackPlans = plansList.length === 0;

  const seedDefaultPlansToFirestore = async (skipId?: string) => {
    for (const defPlan of DEFAULT_COWORK_PLANS) {
      if (skipId && defPlan.id === skipId) continue;
      await setDoc(doc(db, "cowork_plans", defPlan.id), cleanFirestoreData(defPlan), { merge: true });
    }
  };

  const handleImportDefaultPlans = async () => {
    setPlanBusy(true);
    setPlanSaveMsg("");
    try {
      await seedDefaultPlansToFirestore();
      setPlanSaveMsg("✅ Os 3 planos padrão (Standard, Professional e Elite) foram importados e já podem ser editados!");
      showPanelToast("Planos padrão importados para edição!", "success");
    } catch (err: any) {
      console.error("Error importing default plans:", err);
      setPlanSaveMsg("⚠️ Erro ao importar planos padrão: " + (err?.message || "tente novamente."));
    } finally {
      setPlanBusy(false);
    }
  };

  const handleStartEditPlan = (plan: CoworkPlan) => {
    setEditingPlanId(plan.id);
    setNewPlanName(plan.name);
    setNewPlanPrice(Number(plan.price || 0));
    setNewPlanHours(Number(plan.includedHours || 12));
    setNewPlanOrder(Number(plan.order || 1));
    setNewPlanFeatured(Boolean(plan.featured));
    setNewPlanBadgeText(plan.badgeText || "Mais Escolhido");
    setNewPlanActive(plan.active !== false);
    setNewPlanFeatures((plan.features || []).join("\n"));
    setPlanSaveMsg("");
  };

  const handleCancelEditPlan = () => {
    setEditingPlanId(null);
    setNewPlanName("");
    setNewPlanPrice(400);
    setNewPlanHours(12);
    setNewPlanOrder(effectiveAdminPlans.length + 1);
    setNewPlanFeatured(false);
    setNewPlanBadgeText("Mais Escolhido");
    setNewPlanActive(true);
    setNewPlanFeatures("12hrs locação\nSegunda a Domingo das 9hrs às 22hrs\nDesconto em Workshops\nFundo colorido\nIluminação pra vídeo");
    setPlanSaveMsg("");
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlanName.trim()) return;
    setPlanBusy(true);
    setPlanSaveMsg("");
    try {
      const parsedFeatures = newPlanFeatures
        .split(/\r?\n|,/)
        .map((s) => sanitizeText(s, 140))
        .filter(Boolean);

      const isEditing = Boolean(editingPlanId);
      const planId = editingPlanId || "plan-" + Date.now();

      // If Firestore was empty, seed the other default plans so they don't disappear when saving the first edit/addition
      if (isUsingFallbackPlans) {
        await seedDefaultPlansToFirestore(isEditing ? planId : undefined);
      }

      const planPayload: CoworkPlan = {
        id: planId,
        name: sanitizeText(newPlanName, 100),
        price: Math.max(0, Number(newPlanPrice) || 0),
        includedHours: Math.max(1, Number(newPlanHours) || 12),
        order: Math.max(1, Number(newPlanOrder) || 1),
        featured: Boolean(newPlanFeatured),
        badgeText: newPlanFeatured ? sanitizeText(newPlanBadgeText || "Mais Escolhido", 40) : "",
        active: Boolean(newPlanActive),
        features: parsedFeatures,
      };

      await setDoc(doc(db, "cowork_plans", planId), cleanFirestoreData(planPayload), { merge: true });
      const msg = isEditing
        ? `✅ Plano "${planPayload.name}" atualizado com sucesso no site!`
        : `✅ Novo plano "${planPayload.name}" criado e publicado no site!`;
      setPlanSaveMsg(msg);
      showPanelToast(msg, "success");
      setEditingPlanId(null);
      setNewPlanName("");
      setNewPlanPrice(400);
      setNewPlanHours(12);
      setNewPlanOrder(effectiveAdminPlans.length + (isEditing ? 1 : 2));
      setNewPlanFeatured(false);
      setNewPlanBadgeText("Mais Escolhido");
      setNewPlanActive(true);
      setNewPlanFeatures("12hrs locação\nSegunda a Domingo das 9hrs às 22hrs\nDesconto em Workshops\nFundo colorido\nIluminação pra vídeo");
    } catch (err: any) {
      console.error("Error saving plan:", err);
      setPlanSaveMsg("⚠️ Erro ao salvar plano: " + (err?.message || "verifique suas permissões."));
    } finally {
      setPlanBusy(false);
    }
  };

  const handleTogglePlanActive = async (plan: CoworkPlan) => {
    setPlanBusy(true);
    try {
      if (isUsingFallbackPlans) {
        await seedDefaultPlansToFirestore();
      }
      const nextActive = plan.active === false;
      await setDoc(
        doc(db, "cowork_plans", plan.id),
        cleanFirestoreData({ ...plan, active: nextActive }),
        { merge: true }
      );
      showPanelToast(
        nextActive ? `Plano "${plan.name}" ativado no site!` : `Plano "${plan.name}" pausado (oculto no site).`,
        "success"
      );
    } catch (err) {
      console.error("Error toggling plan active:", err);
    } finally {
      setPlanBusy(false);
    }
  };

  const handleTogglePlanFeatured = async (plan: CoworkPlan) => {
    setPlanBusy(true);
    try {
      if (isUsingFallbackPlans) {
        await seedDefaultPlansToFirestore();
      }
      const nextFeatured = !plan.featured;
      await setDoc(
        doc(db, "cowork_plans", plan.id),
        cleanFirestoreData({
          ...plan,
          featured: nextFeatured,
          badgeText: nextFeatured ? plan.badgeText || "Mais Escolhido" : "",
        }),
        { merge: true }
      );
      showPanelToast(
        nextFeatured ? `"${plan.name}" marcado como Destaque!` : `Destaque removido de "${plan.name}".`,
        "success"
      );
    } catch (err) {
      console.error("Error toggling plan featured:", err);
    } finally {
      setPlanBusy(false);
    }
  };

  const handleDeletePlan = async (plan: CoworkPlan) => {
    const confirmed = window.confirm(
      `Tem certeza que deseja excluir o plano "${plan.name}" (R$ ${plan.price}/mês)?\n\nEle será removido imediatamente do site e da calculadora.`
    );
    if (!confirmed) return;
    setPlanBusy(true);
    try {
      if (isUsingFallbackPlans) {
        // Persist all OTHER default plans so deleting one default plan actually removes only that one
        await seedDefaultPlansToFirestore(plan.id);
      } else {
        await deleteDoc(doc(db, "cowork_plans", plan.id));
      }
      if (editingPlanId === plan.id) {
        handleCancelEditPlan();
      }
      showPanelToast(`Plano "${plan.name}" excluído.`, "info");
    } catch (err) {
      console.error("Error deleting plan:", err);
    } finally {
      setPlanBusy(false);
    }
  };

  // Admin Asset/Equipment Registration
  const handleAddEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEquipName) return;
    setAssetSaveMsg("");

    const newEq: Equipment = {
      id: "eq-" + Date.now(),
      name: sanitizeText(newEquipName, 100),
      category: newEquipCategory,
      price: Number(newEquipPrice),
      description: sanitizeText(newEquipDesc, 300),
      isAvailable: true
    };

    const updated = [...equipments, newEq];
    setEquipments(updated);

    try {
      // Save to settings/simulator
      await updateDoc(doc(db, "settings", "simulator"), cleanFirestoreData({
        equipments: updated
      }));

      // Also write directly to equipment collection
      await setDoc(doc(db, "equipment", newEq.id), cleanFirestoreData(newEq));

      setAssetSaveMsg("Ativo / Equipamento cadastrado com sucesso!");
      setNewEquipName("");
      setNewEquipDesc("");
    } catch (err) {
      console.error("Error adding equipment asset:", err);
    }
  };

  const toggleEquipmentAvailability = async (eqId: string) => {
    const updated = equipments.map(e => e.id === eqId ? { ...e, isAvailable: !e.isAvailable } : e);
    setEquipments(updated);
    try {
      await updateDoc(doc(db, "settings", "simulator"), cleanFirestoreData({ equipments: updated }));
      const eqItem = updated.find(e => e.id === eqId);
      if (eqItem) {
        await updateDoc(doc(db, "equipment", eqId), cleanFirestoreData({ isAvailable: eqItem.isAvailable }));
      }
    } catch (err) {
      console.error("Error toggling equipment availability:", err);
    }
  };

  const handleDeleteEquipment = async (eqId: string) => {
    const updated = equipments.filter(e => e.id !== eqId);
    setEquipments(updated);
    try {
      await updateDoc(doc(db, "settings", "simulator"), cleanFirestoreData({ equipments: updated }));
      await deleteDoc(doc(db, "equipment", eqId));
    } catch (err) {
      console.error("Error deleting equipment:", err);
    }
  };

  // User & Booking Admin Actions (Toggle Admin, Block/Unblock, Delete User, Cancel Booking, Delete Booking)
  const handleToggleUserAdmin = async (userId: string, currentRole: string) => {
    const nextRole = currentRole === "admin" ? "client" : "admin";
    try {
      await updateDoc(doc(db, "users", userId), cleanFirestoreData({ role: nextRole }));
      logActivityEvent('settings_updated', profileName, `Alterado cargo do usuário ${userId} para ${nextRole}`);
    } catch (err: any) {
      console.error("Error updating user role:", err);
      alert("Erro ao alterar cargo do usuário: " + err.message);
    }
  };

  const handleToggleUserBlock = async (userId: string, userName: string, currentBlocked?: boolean) => {
    const actionText = currentBlocked ? "DESBLOQUEAR" : "BLOQUEAR";
    if (window.confirm(`Tem certeza que deseja ${actionText} o acesso do usuário "${userName || userId}"?`)) {
      try {
        await updateDoc(doc(db, "users", userId), cleanFirestoreData({ isBlocked: !currentBlocked }));
        logActivityEvent('settings_updated', profileName, `Usuário ${userName || userId} foi ${currentBlocked ? 'desbloqueado' : 'bloqueado'}`);
      } catch (err: any) {
        console.error("Error toggling user block status:", err);
        alert("Erro ao alterar status de bloqueio: " + err.message);
      }
    }
  };

  const handleDeleteUser = async (userId: string, userName: string, userEmail: string) => {
    if (window.confirm(`⚠️ EXCLUIR USUÁRIO PERMANENTEMENTE\n\nTem certeza que deseja excluir o cadastro de "${userName || userEmail}" (${userEmail})?\n\nEsta ação removerá o registro do banco de dados.`)) {
      try {
        await deleteDoc(doc(db, "users", userId));
        logActivityEvent('settings_updated', profileName, `Usuário ${userName || userEmail} (${userId}) excluído`);
        alert("✅ Usuário excluído com sucesso!");
      } catch (err: any) {
        console.error("Error deleting user:", err);
        alert("Erro ao excluir usuário: " + err.message);
      }
    }
  };

  const handleCancelBooking = async (bookingId: string, clientName: string) => {
    if (window.confirm(`CANCELAR LOCAÇÃO: Deseja alterar o status da reserva #${bookingId} (${clientName}) para CANCELADA?`)) {
      const targetBooking =
        allBookings.find((b) => b.id === bookingId) ||
        myBookings.find((b) => b.id === bookingId);
      try {
        await updateDoc(
          doc(db, "bookings", bookingId),
          cleanFirestoreData({ status: "Cancelada", updatedAt: new Date().toISOString() })
        );
        if (role === "admin") {
          await updateDoc(doc(db, "booked_slots", bookingId), { status: "Cancelada" }).catch(() => {});
          // If deposit was paid and cancellation respects 48h rule, issue 30-day R$ 100 credit automatically
          if (targetBooking?.depositPaid && targetBooking.clientEmail) {
            const origTs = parseBookingScheduleTime(targetBooking.date, targetBooking.timeSlot);
            const hoursLeft = origTs !== Number.MAX_SAFE_INTEGER ? (origTs - Date.now()) / (1000 * 60 * 60) : 999;
            if (hoursLeft >= 48) {
              const alreadyExists = clientCredits.some((c) => c.sourceBookingId === targetBooking.id);
              if (!alreadyExists) {
                const newCredit = create30DayCredit({
                  userEmail: targetBooking.clientEmail,
                  userName: targetBooking.clientName,
                  amount: 100,
                  sourceBookingId: targetBooking.id,
                });
                const nextCredits = [newCredit, ...clientCredits];
                await setDoc(
                  doc(db, "site_settings", "client_credits"),
                  cleanFirestoreData({ items: nextCredits, updatedAt: new Date().toISOString() }),
                  { merge: true }
                ).catch(() => {});
                showPanelToast(
                  `Locação #${bookingId} cancelada. Saldo de R$ 100,00 (30 dias) creditado para ${targetBooking.clientName}.`,
                  "success"
                );
              }
            }
          }
        }
        // Notify backend (releases public booked_slots for non-admin owners and sends email alerts)
        if (targetBooking) {
          const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
          fetch("/api/send-cancelled-booking-email", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            body: JSON.stringify({
              bookingId: targetBooking.id,
              clientName: targetBooking.clientName,
              clientEmail: targetBooking.clientEmail,
              clientPhone: targetBooking.clientPhone,
              spaceName: targetBooking.spaceName,
              date: targetBooking.date,
              timeSlot: targetBooking.timeSlot,
              totalPrice: targetBooking.totalPrice,
              depositPaid: targetBooking.depositPaid,
              cancelledBy: role === "admin" ? "Administrador / Painel" : "Cliente / Painel do Usuário",
            }),
          }).catch(() => {});
        }
        logActivityEvent('booking_status_updated', profileName, `Locação #${bookingId} de ${clientName} foi cancelada`);
        showPanelToast(`Locação #${bookingId} cancelada e horário liberado na agenda.`, "success");
      } catch (err: any) {
        console.error("Error canceling booking:", err);
        showPanelToast("Erro ao cancelar locação: " + err.message, "error");
      }
    }
  };

  const handleDeleteBooking = async (bookingId: string, clientName: string) => {
    if (window.confirm(`⚠️ EXCLUIR LOCAÇÃO PERMANENTEMENTE\n\nTem certeza que deseja EXCLUIR a reserva #${bookingId} de "${clientName}"?\n\nEsta ação removerá definitivamente o registro do sistema e liberará o horário na agenda.`)) {
      try {
        await deleteDoc(doc(db, "bookings", bookingId));
        await deleteDoc(doc(db, "booked_slots", bookingId)).catch(() => {});
        setSelectedBookingIds((prev) => prev.filter((id) => id !== bookingId));
        logActivityEvent('booking_status_updated', profileName, `Locação #${bookingId} de ${clientName} excluída permanentemente`);
        showPanelToast(`Locação #${bookingId} excluída permanentemente.`, "info");
      } catch (err: any) {
        console.error("Error deleting booking:", err);
        showPanelToast("Erro ao excluir locação: " + err.message, "error");
      }
    }
  };

  const normalizeDateToIsoInput = (dateStr?: string): string => {
    if (!dateStr) return "";
    const clean = dateStr.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(clean)) {
      const [dd, mm, yyyy] = clean.split("/");
      return `${yyyy}-${mm}-${dd}`;
    }
    return clean;
  };

  const handleStartReschedule = (b: Booking) => {
    if (reschedulingId === b.id) {
      setReschedulingId(null);
      return;
    }
    setReschedulingId(b.id);
    setRescheduleDate(normalizeDateToIsoInput(b.date));
    setRescheduleSlot(b.timeSlot || "09:00 às 13:00");
  };

  const evaluateReschedulePolicy = (originalDate?: string, originalSlot?: string, targetDate?: string) => {
    const origTs = parseBookingScheduleTime(originalDate, originalSlot);
    const nowTs = Date.now();
    const hasValidOrig = origTs !== Number.MAX_SAFE_INTEGER;
    const hoursUntilOriginal = hasValidOrig ? (origTs - nowTs) / (1000 * 60 * 60) : null;
    const violates48h = hoursUntilOriginal !== null && hoursUntilOriginal < 48;

    let daysFromOriginal: number | null = null;
    let violates30d = false;
    if (hasValidOrig && targetDate) {
      const targetTs = parseBookingScheduleTime(targetDate, originalSlot);
      if (targetTs !== Number.MAX_SAFE_INTEGER) {
        daysFromOriginal = Math.ceil((targetTs - origTs) / (1000 * 60 * 60 * 24));
        violates30d = daysFromOriginal > 30 || daysFromOriginal < 0;
      }
    }

    return { hoursUntilOriginal, violates48h, daysFromOriginal, violates30d };
  };

  const handleSaveReschedule = async (b: Booking) => {
    const cleanDate = rescheduleDate.trim();
    const cleanSlot = rescheduleSlot.trim();
    if (!cleanDate || !cleanSlot) {
      showPanelToast("Informe a nova data e o novo horário para remarcar.", "error");
      return;
    }

    const policy = evaluateReschedulePolicy(b.date, b.timeSlot, cleanDate);
    if (policy.violates48h || policy.violates30d) {
      const reasons: string[] = [];
      if (policy.violates48h) {
        reasons.push("• Antecedência inferior a 48 horas (pela regra contratual, o cliente perde o valor da reserva).");
      }
      if (policy.violates30d) {
        reasons.push(
          `• A nova data (${formatBookingDateBr(cleanDate)}) está fora da janela de até 30 dias da data original (${formatBookingDateBr(b.date)}).`
        );
      }
      const proceed = window.confirm(
        `⚠️ ATENÇÃO À REGRA DE REMARCAÇÃO:\n\n${reasons.join("\n")}\n\nComo administrador, deseja liberar esta remarcação em caráter de exceção mesmo assim?`
      );
      if (!proceed) return;
    }

    setRescheduleSaving(true);
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(
        doc(db, "bookings", b.id),
        cleanFirestoreData({
          date: cleanDate,
          timeSlot: cleanSlot,
          updatedAt: nowIso,
        })
      );
      const slotStatus = b.status === "Concluída" ? "Reservada" : b.status;
      await setDoc(
        doc(db, "booked_slots", b.id),
        cleanFirestoreData({
          date: cleanDate,
          timeSlot: cleanSlot,
          spaceId: b.spaceId || "prisma",
          status: slotStatus,
          bookingId: b.id,
        }),
        { merge: true }
      ).catch(() => {});

      logActivityEvent(
        "booking_status_updated",
        profileName,
        `Locação #${b.id} (${b.clientName}) remarcada para ${cleanDate} (${cleanSlot})`
      );
      showPanelToast(`Locação #${b.id} remarcada para ${formatBookingDateBr(cleanDate)} (${cleanSlot}).`, "success");
      setReschedulingId(null);
    } catch (err: any) {
      showPanelToast("Erro ao remarcar locação: " + err.message, "error");
    } finally {
      setRescheduleSaving(false);
    }
  };

  const toggleSelectBooking = (bookingId: string) => {
    setSelectedBookingIds((prev) =>
      prev.includes(bookingId) ? prev.filter((id) => id !== bookingId) : [...prev, bookingId]
    );
  };

  const buildBookingWhatsAppUrl = (b: Booking): string => {
    const rawDigits = (b.clientPhone || "").replace(/\D/g, "");
    const phone = rawDigits.startsWith("55") ? rawDigits : rawDigits ? `55${rawDigits}` : "5511960623320";
    const remaining = Math.max(0, (b.totalPrice || 0) - (b.depositPaid ? 100 : 0));
    const msg = [
      `Olá ${b.clientName || ""}! Tudo bem? Aqui é do *Triângulo Estúdio* 📸`,
      ``,
      `Confirmando sua locação *#${b.id}*:`,
      `📅 Data: *${formatBookingDateBr(b.date)}*`,
      `⏰ Horário: *${b.timeSlot || "-"}* (${b.durationHours}h)`,
      `📍 Endereço: *Largo do Paissandu, 72 - Conj. 1803* (Centro, SP — próximo ao Metrô República/São Bento)`,
      `💰 Saldo no dia: *R$ ${remaining.toFixed(2).replace(".", ",")}* ${b.depositPaid ? "(Sinal R$ 100 pago ✅)" : "(Sinal R$ 100 pendente)"}`,
      ``,
      `⚠️ Lembrete: o horário conta rigorosamente a partir do horário agendado (atrasos não são descontados). Recomendamos chegar 10 min antes!`,
    ].join("\n");
    return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  };

  const handleOpenInspection = (b: Booking) => {
    if (inspectingBookingId === b.id) {
      setInspectingBookingId(null);
      setInspectionDraft(null);
      return;
    }
    const existing = bookingInspections[b.id];
    setInspectingBookingId(b.id);
    setInspectionDraft(
      existing || {
        bookingId: b.id,
        cycloramaClean: true,
        flashesTested: true,
        propsOk: true,
        checkInDone: false,
        checkOutDone: false,
        notes: "",
        updatedAt: new Date().toISOString(),
        updatedBy: user?.email || "admin",
      }
    );
  };

  const handleSaveInspection = async () => {
    if (!inspectionDraft) return;
    setSavingInspection(true);
    try {
      const updatedRecord: BookingInspection = {
        ...inspectionDraft,
        updatedAt: new Date().toISOString(),
        updatedBy: user?.email || "admin",
      };
      const nextRecords = {
        ...bookingInspections,
        [inspectionDraft.bookingId]: updatedRecord,
      };
      await setDoc(
        doc(db, "site_settings", "booking_inspections"),
        cleanFirestoreData({ records: nextRecords, updatedAt: new Date().toISOString() }),
        { merge: true }
      );
      setBookingInspections(nextRecords);
      showPanelToast(`Vistoria da locação #${inspectionDraft.bookingId} salva com sucesso.`, "success");
      setInspectingBookingId(null);
    } catch (err: any) {
      showPanelToast("Erro ao salvar vistoria: " + err.message, "error");
    } finally {
      setSavingInspection(false);
    }
  };

  const handleSendPostSessionEmail = async (b: Booking, silent = false) => {
    if (!b.clientEmail) return;
    setSendingPostSessionId(b.id);
    try {
      const clientBookings = allBookings.filter(
        (item) => (item.clientEmail || "").toLowerCase().trim() === b.clientEmail.toLowerCase().trim()
      );
      const loyalty = computeLoyaltyProgress(clientBookings);
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await fetch("/api/bookings/post-session-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          bookingId: b.id,
          clientName: b.clientName,
          clientEmail: b.clientEmail,
          date: formatBookingDateBr(b.date),
          totalHoursAccumulated: loyalty.totalHours,
          hoursRemainingForFreeHour: loyalty.remainingHours,
        }),
      });
      if (!silent) {
        if (res.ok) {
          showPanelToast(`E-mail pós-sessão (Avaliação Google + Fidelidade) enviado para ${b.clientEmail}.`, "success");
        } else {
          showPanelToast("E-mail pós-sessão registrado (SMTP indisponível no modo local).", "info");
        }
      }
    } catch {
      if (!silent) showPanelToast("Falha ao disparar e-mail pós-sessão.", "error");
    } finally {
      setSendingPostSessionId(null);
    }
  };

  const handleBulkCancelBookings = async (ids: string[]) => {
    if (!ids.length) return;
    if (!window.confirm(`Deseja marcar ${ids.length} locação(ões) selecionada(s) como CANCELADA e liberar os horários na agenda?`)) {
      return;
    }
    setBulkProcessing(true);
    try {
      const nowIso = new Date().toISOString();
      await Promise.all(
        ids.map(async (id) => {
          await updateDoc(doc(db, "bookings", id), cleanFirestoreData({ status: "Cancelada", updatedAt: nowIso }));
          await updateDoc(doc(db, "booked_slots", id), { status: "Cancelada" }).catch(() => {});
        })
      );
      logActivityEvent("booking_status_updated", profileName, `${ids.length} locações canceladas em massa`);
      setSelectedBookingIds([]);
      showPanelToast(`${ids.length} locação(ões) cancelada(s) e liberada(s) na agenda.`, "success");
    } catch (err: any) {
      showPanelToast("Erro ao cancelar em massa: " + err.message, "error");
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleBulkDeleteBookings = async (ids: string[]) => {
    if (!ids.length) return;
    if (!window.confirm(`⚠️ EXCLUIR ${ids.length} LOCAÇÃO(ÕES) EM MASSA\n\nTem certeza que deseja excluir permanentemente ${ids.length} registro(s) selecionado(s)? Esta ação não pode ser desfeita.`)) {
      return;
    }
    setBulkProcessing(true);
    try {
      await Promise.all(
        ids.map(async (id) => {
          await deleteDoc(doc(db, "bookings", id));
          await deleteDoc(doc(db, "booked_slots", id)).catch(() => {});
        })
      );
      logActivityEvent("booking_status_updated", profileName, `${ids.length} locações excluídas em massa`);
      setSelectedBookingIds([]);
      showPanelToast(`${ids.length} locação(ões) excluída(s) permanentemente.`, "info");
    } catch (err: any) {
      showPanelToast("Erro ao excluir em massa: " + err.message, "error");
    } finally {
      setBulkProcessing(false);
    }
  };

  // Auth Submit Handlers
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setAuthSuccess("");
    setAuthLoading(true);

    if (!email || !password || !name) {
      setAuthError("Por favor preencha todos os campos.");
      setAuthLoading(false);
      return;
    }

    if (password !== confirmPassword) {
      setAuthError("As senhas digitadas não coincidem. Por favor, verifique.");
      setAuthLoading(false);
      return;
    }

    if (isSuspiciousInput(name) || isSuspiciousInput(email)) {
      setAuthError("Dados de cadastro inválidos ou caracteres não permitidos.");
      setAuthLoading(false);
      return;
    }

    if (!checkRateLimit("register_attempt", 5, 60000)) {
      setAuthError("Limite de tentativas de cadastro excedido. Aguarde 1 minuto.");
      setAuthLoading(false);
      return;
    }

    const cleanUserEmail = sanitizeEmail(email);
    const cleanUserName = sanitizeText(name, 100);
    const cleanUserPhone = sanitizePhone(phone);

    try {
      // 1. Query Firestore first by email to check if a user document exists
      const userQuery = query(collection(db, "users"), where("email", "==", cleanUserEmail));
      const existingUserDocs = await getDocs(userQuery);

      if (!existingUserDocs.empty) {
        setAuthError("Este e-mail já está cadastrado no sistema. Por favor, vá na aba 'Entrar' e digite sua senha ou clique em 'Esqueci minha senha'.");
        setAuthLoading(false);
        return;
      }

      let uid = "";
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanUserEmail, password);
        uid = cred.user.uid;
      } catch (authErr: any) {
        if (authErr.code === 'auth/email-already-in-use') {
          // If auth user exists but no Firestore doc, attempt sign in with password to finalize registration
          try {
            const loginCred = await signInWithEmailAndPassword(auth, cleanUserEmail, password);
            uid = loginCred.user.uid;
          } catch (loginErr: any) {
            setAuthError("Este e-mail já possui uma conta cadastrada. Vá para a aba 'Entrar' e informe sua senha, ou clique em 'Esqueci minha senha'.");
            setAuthLoading(false);
            return;
          }
        } else {
          throw authErr;
        }
      }

      const isAdminEmail = cleanUserEmail === "kakatdb@gmail.com" || cleanUserEmail === "contato@triangulofotoclub.com.br";

      await setDoc(doc(db, "users", uid), cleanFirestoreData({
        uid: uid,
        email: cleanUserEmail,
        name: cleanUserName,
        phone: cleanUserPhone,
        role: isAdminEmail ? "admin" : "client",
        avatarUrl: "",
        createdAt: new Date().toLocaleDateString("pt-BR"),
        authProvider: "password"
      }));

      logActivityEvent('user_signup', cleanUserEmail, `Novo usuário registrado: ${cleanUserName} (${cleanUserEmail})`);

      // Trigger Welcome email to User and Admin Notification Email
      try {
        await fetch('/api/send-welcome-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanUserEmail,
            name: cleanUserName,
            phone: cleanUserPhone
          })
        });
      } catch (emailErr) {
        console.error("Erro ao solicitar envio de e-mail de cadastro:", emailErr);
      }

      setAuthSuccess("Cadastro realizado! Seja bem-vindo.");
      setIsRegistering(false);
    } catch (error: any) {
      logSecurityEvent('suspicious_input', 'medium', `Falha ao cadastrar usuário com e-mail: ${email}`, email);
      setAuthError(error.message || "Erro ao realizar cadastro.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setAuthSuccess("");
    setAuthLoading(true);

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (!cleanEmail || !cleanPassword) {
      setAuthError("E-mail e senha são necessários.");
      setAuthLoading(false);
      return;
    }

    // Rate Limiter to protect against Brute Force attacks (max 5 attempts per minute per email)
    if (!checkRateLimit(`login_${cleanEmail}`, 5, 60000)) {
      setAuthError("Muitas tentativas malsucedidas de login. Por segurança, aguarde 1 minuto antes de tentar novamente.");
      logSecurityEvent('rate_limit_exceeded', cleanEmail, `Bloqueio temporário de anti-brute force ativado para ${cleanEmail}`, 'high');
      setAuthLoading(false);
      return;
    }

    try {
      const userCred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
      logActivityEvent('user_login', cleanEmail, `Login efetuado com sucesso (UID: ${userCred.user.uid})`);
    } catch (error: any) {
      logSecurityEvent('failed_login', cleanEmail, `Tentativa de login malsucedida (senha incorreta ou e-mail inexistente): ${cleanEmail}`, 'medium');
      setAuthError("Credenciais inválidas. Verifique seu e-mail e senha, ou acesse com a opção 'Continuar com o Google'.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthError("");
    setAuthSuccess("");
    setAuthLoading(true);

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const gUser = result.user;
      const gEmail = gUser.email?.toLowerCase().trim() || "";
      const isAdminEmail = gEmail === "kakatdb@gmail.com" || gEmail === "contato@triangulofotoclub.com.br";

      const userDocRef = doc(db, "users", gUser.uid);
      const userSnap = await getDoc(userDocRef);
      if (!userSnap.exists()) {
        await setDoc(userDocRef, cleanFirestoreData({
          uid: gUser.uid,
          email: gEmail,
          name: gUser.displayName || (isAdminEmail ? "Administrador Triângulo" : "Criativo"),
          role: isAdminEmail ? "admin" : "client",
          avatarUrl: gUser.photoURL || "",
          createdAt: new Date().toLocaleDateString("pt-BR"),
          authProvider: "google"
        }));
      } else if (isAdminEmail && userSnap.data()?.role !== "admin") {
        await updateDoc(userDocRef, cleanFirestoreData({ role: "admin" }));
      }

      if (isAdminEmail) {
        localStorage.setItem("triangulo_admin_session", JSON.stringify({
          uid: gUser.uid,
          email: gEmail,
          name: gUser.displayName || "Administrador Triângulo",
          role: "admin"
        }));
      }

      logActivityEvent('user_login', gEmail, `Login com Google efetuado com sucesso (UID: ${gUser.uid})`);
      setAuthSuccess(isAdminEmail ? "Acesso de Administrador liberado via Conta Google!" : "Login com Google realizado com sucesso!");
    } catch (error: any) {
      if (error.code === 'auth/popup-closed-by-user') {
        setAuthError("Login com Google cancelado. A janela foi fechada antes de concluir.");
      } else if (error.code === 'auth/popup-blocked') {
        setAuthError("O navegador bloqueou a janela pop-up do Google. Permita pop-ups para este site.");
      } else if (error.code === 'auth/unauthorized-domain' || error.message?.includes('auth/unauthorized-domain')) {
        const currentHostname = typeof window !== 'undefined' ? window.location.hostname : 'trianguloestudio.online';
        setAuthError(`Domínio não autorizado pelo Firebase (${currentHostname}). Para permitir o login com o Google na hospedagem, adicione "${currentHostname}" aos Domínios Autorizados no Firebase Console (Authentication > Configurações > Domínios autorizados).`);
      } else if (error.code === 'auth/cancelled-popup-request') {
        // Ignored
      } else {
        setAuthError(error.message || "Erro ao fazer login com o Google.");
      }
      logSecurityEvent('failed_google_login', 'anonymous', `Falha no login com Google: ${error.message}`, 'medium');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setAuthError("Insira seu e-mail no campo acima para receber o link de redefinição.");
      return;
    }

    if (!checkRateLimit(`reset_${cleanEmail}`, 3, 60000)) {
      setAuthError("Muitas solicitações de redefinição de senha. Aguarde 1 minuto.");
      return;
    }

    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      logSecurityEvent('password_reset_request', cleanEmail, `Solicitação de redefinição de senha enviada para ${cleanEmail}`, 'low');
      setAuthSuccess(`Link de redefinição enviado com sucesso para ${cleanEmail}! Verifique sua caixa de entrada e spam para cadastrar sua nova senha.`);
      setAuthError("");
    } catch (err: any) {
      if (err.code === 'auth/user-not-found') {
        setAuthError(`Nenhuma conta encontrada com o e-mail ${cleanEmail}. Clique em 'Cadastre-se aqui' abaixo para criar seu acesso agora.`);
      } else if (err.code === 'auth/invalid-email') {
        setAuthError("Formato de e-mail inválido. Verifique o endereço digitado.");
      } else {
        setAuthError("Erro ao enviar e-mail de redefinição. Verifique se o e-mail está correto ou tente cadastrar-se.");
      }
    }
  };

  const handleLogout = async () => {
    localStorage.removeItem("triangulo_admin_session");
    setUser(null);
    setRole("client");
    await signOut(auth);
    onClose();
  };

  // Compute Photographer Frequency Stats
  const userFrequencyMap = React.useMemo(() => {
    const map: Record<string, { email: string; name: string; phone: string; count: number; totalSpent: number; lastDate: string }> = {};
    allBookings.forEach((b) => {
      const em = b.clientEmail?.toLowerCase().trim() || "desconhecido";
      if (!map[em]) {
        map[em] = {
          email: em,
          name: b.clientName || em.split("@")[0],
          phone: b.clientPhone || "-",
          count: 0,
          totalSpent: 0,
          lastDate: b.date || "-"
        };
      }
      map[em].count += 1;
      map[em].totalSpent += b.totalPrice || 0;
      if (b.date && b.date > map[em].lastDate) {
        map[em].lastDate = b.date;
      }
    });

    return Object.values(map).sort((a, b) => b.count - a.count);
  }, [allBookings]);

  const handleSaveMarketingSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setMarketingSaveSuccess("");
    try {
      await setDoc(doc(db, "site_settings", "integrations"), cleanFirestoreData(marketingSettings), { merge: true });
      logActivityEvent('settings_updated', user?.email, 'Configurações de Marketing, GA4, Google Ads, Meta Pixel e Google Meu Negócio atualizadas com sucesso.');
      setMarketingSaveSuccess("Integrações do Google e Meta salvas no banco de dados!");
      setTimeout(() => setMarketingSaveSuccess(""), 4000);
    } catch (err: any) {
      alert("Erro ao salvar integrações de marketing: " + err.message);
    }
  };

  const handleSaveSeoSettings = async (newSettings: SeoSettings) => {
    setIsSavingSeo(true);
    try {
      const payload = {
        ...newSettings,
        updatedAt: new Date().toISOString()
      };
      await setDoc(doc(db, "site_settings", "seo"), cleanFirestoreData(payload), { merge: true });
      setSeoSettings(newSettings);

      // Dynamically update document title and head tags immediately in the browser
      if (typeof document !== "undefined") {
        document.title = newSettings.title;
        const metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc) metaDesc.setAttribute("content", newSettings.metaDescription);
        const metaKw = document.querySelector('meta[name="keywords"]');
        if (metaKw) metaKw.setAttribute("content", newSettings.keywords);
        const ogTitle = document.querySelector('meta[property="og:title"]');
        if (ogTitle) ogTitle.setAttribute("content", newSettings.title);
        const ogDesc = document.querySelector('meta[property="og:description"]');
        if (ogDesc) ogDesc.setAttribute("content", newSettings.metaDescription);
      }

      logActivityEvent('settings_updated', user?.email, 'Configurações de SEO e buscas por IA (Google/ChatGPT/Perplexity) atualizadas.');
    } catch (err: any) {
      alert("Erro ao salvar SEO: " + err.message);
      throw err;
    } finally {
      setIsSavingSeo(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/85 backdrop-blur-md z-40"
          />

          {/* Slide-over or Fullscreen panel container */}
          <motion.div
            initial={standaloneAppMode ? { opacity: 0 } : { x: "100%" }}
            animate={standaloneAppMode ? { opacity: 1 } : { x: 0 }}
            exit={standaloneAppMode ? { opacity: 0 } : { x: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            className={cn(
              "z-50 flex flex-col bg-stone-950 text-left overflow-hidden transition-all duration-300",
              standaloneAppMode || isFullScreen
                ? "fixed inset-0 w-full h-[100dvh] border-none"
                : "fixed right-0 top-0 bottom-0 ml-auto w-full max-w-5xl border-l border-white/10 shadow-2xl"
            )}
          >
            {/* Header (with iOS Dynamic Island safe-area clearance in all modes) */}
            <div className="px-4 pb-4 pt-[calc(env(safe-area-inset-top)+0.9rem)] sm:px-6 sm:pb-5 sm:pt-[calc(env(safe-area-inset-top)+1.25rem)] border-b border-white/10 flex items-center justify-between gap-2 bg-stone-900 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded bg-[#d93838]/10 border border-[#d93838]/30 flex items-center justify-center text-[#d93838]">
                  <User size={18} />
                </div>
                <div>
                  <h4 className="font-display font-extrabold text-sm uppercase tracking-wider text-white">
                    {user ? (role === "admin" ? "Painel Administrativo Triângulo" : `Área do Locador • ${profileName}`) : "Acesso à Conta"}
                  </h4>
                  <p className="text-[10px] font-mono text-zinc-400">
                    {user ? user.email : "Gestão de Reservas, Contratos e Ativos"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {user && (
                  <>
                    {/* Session Status / Timeout Indicator */}
                    {isPersistentAppSession ? (
                      <div
                        title="Modo Aplicativo: você permanece conectado até clicar em Sair"
                        className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-stone-950 border border-emerald-500/30 rounded font-mono text-[10px] text-emerald-400"
                      >
                        <ShieldCheck size={12} />
                        <span>Sessão Contínua</span>
                      </div>
                    ) : (
                      <div 
                        title="Tempo restante de sessão por inatividade (30min)"
                        className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-stone-950 border border-emerald-500/30 rounded font-mono text-[10px] text-emerald-400"
                      >
                        <Clock size={12} className="animate-pulse" />
                        <span>{Math.floor(sessionTimeLeft / 60)}m {sessionTimeLeft % 60}s</span>
                      </div>
                    )}

                    {/* Toggle Fullscreen / Windowed Mode */}
                    <button
                      onClick={() => setIsFullScreen(!isFullScreen)}
                      className="text-zinc-300 hover:text-white font-mono text-[10px] uppercase tracking-wider px-2.5 py-1.5 border border-white/10 hover:border-white/30 rounded transition-all cursor-pointer flex items-center gap-1 bg-stone-950"
                    >
                      {isFullScreen ? (
                        <>
                          <Minimize2 size={13} /> <span className="hidden sm:inline">Gaveta</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 size={13} /> <span className="hidden sm:inline">Tela Cheia</span>
                        </>
                      )}
                    </button>

                    {/* Alternate to Website View */}
                    <button
                      onClick={() => {
                        setIsFullScreen(false);
                        onClose();
                      }}
                      className="text-zinc-300 hover:text-white font-mono text-[10px] uppercase tracking-wider px-2.5 py-1.5 border border-brand-red/40 hover:border-brand-red rounded transition-all cursor-pointer flex items-center gap-1 bg-brand-red/10"
                    >
                      <Globe size={13} className="text-brand-red" />
                      <span className="hidden sm:inline">Alternar p/ Site</span>
                    </button>

                    <button
                      onClick={handleLogout}
                      className="text-zinc-400 hover:text-red-400 font-mono text-[10px] uppercase tracking-wider px-3 py-1.5 border border-white/10 hover:border-red-500/30 rounded transition-all cursor-pointer"
                    >
                      Sair
                    </button>
                  </>
                )}
                <button
                  onClick={onClose}
                  aria-label="Fechar painel"
                  className="text-zinc-300 hover:text-white min-w-[40px] min-h-[40px] flex items-center justify-center rounded-md border border-white/10 bg-stone-950/60 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <X size={20} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Non-blocking Toast Banner (Refine Admin Pattern) */}
            <AnimatePresence>
              {panelToast && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "mx-4 mt-3 px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 shadow-lg shrink-0",
                    panelToast.type === "success"
                      ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
                      : panelToast.type === "error"
                      ? "bg-red-950/90 border-red-500/40 text-red-200"
                      : "bg-stone-900/95 border-white/15 text-zinc-200"
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {panelToast.type === "success" ? (
                      <CheckCircle2 size={15} strokeWidth={1.75} aria-hidden="true" className="text-emerald-400 shrink-0" />
                    ) : panelToast.type === "error" ? (
                      <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" className="text-red-400 shrink-0" />
                    ) : (
                      <Bell size={15} strokeWidth={1.75} aria-hidden="true" className="text-sky-400 shrink-0" />
                    )}
                    <span className="truncate">{panelToast.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPanelToast(null)}
                    aria-label="Fechar aviso"
                    className="text-zinc-400 hover:text-white p-0.5 cursor-pointer shrink-0"
                  >
                    <X size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Main Content Area */}
            <div className="flex-1 overflow-y-auto flex flex-col">
              {!user ? (
                /* AUTH FORM (LOGIN / REGISTER) */
                <div className="max-w-md mx-auto my-auto w-full p-8 space-y-6 text-center">
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-1.5 bg-stone-900 border border-white/10 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => { setIsRegistering(false); setAuthError(""); setAuthSuccess(""); }}
                        className={cn(
                          "py-2 rounded-md text-xs font-semibold transition-all cursor-pointer",
                          !isRegistering ? "bg-brand-red text-white shadow-sm" : "text-zinc-400 hover:text-white"
                        )}
                      >
                        Entrar
                      </button>
                      <button
                        type="button"
                        onClick={() => { setIsRegistering(true); setAuthError(""); setAuthSuccess(""); }}
                        className={cn(
                          "py-2 rounded-md text-xs font-semibold transition-all cursor-pointer",
                          isRegistering ? "bg-brand-red text-white shadow-sm" : "text-zinc-400 hover:text-white"
                        )}
                      >
                        Criar Conta Grátis
                      </button>
                    </div>
                    <h3 className="font-display text-2xl font-bold uppercase tracking-wide pt-1">
                      {isRegistering ? "Criar Conta Gratuita" : "Entrar no Estúdio"}
                    </h3>
                    <p className="text-zinc-400 text-xs font-sans leading-relaxed">
                      {isRegistering
                        ? "Cadastre-se mesmo sem reservar agora: baixe fotos e vídeos do estúdio para enviar aos seus clientes, consulte as regras de uso e agende quando quiser."
                        : "Acesse suas locações, contratos, regras de uso e materiais do estúdio."}
                    </p>
                  </div>

                  {authError && (
                    <div className="bg-red-950/60 border border-red-500/30 text-red-300 p-3 rounded text-xs text-left flex items-start gap-2">
                      <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                      <span>{authError}</span>
                    </div>
                  )}

                  {authSuccess && (
                    <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 p-3 rounded text-xs text-left flex items-start gap-2">
                      <Check size={16} className="shrink-0 mt-0.5" />
                      <span>{authSuccess}</span>
                    </div>
                  )}

                  {/* Google Login Button */}
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={handleGoogleLogin}
                      disabled={authLoading}
                      className="w-full flex items-center justify-center gap-3 bg-white hover:bg-zinc-100 text-stone-900 font-sans font-medium text-xs py-3 px-4 rounded border border-zinc-200 transition-all cursor-pointer shadow-sm hover:shadow active:scale-[0.99] disabled:opacity-50"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                      </svg>
                      <span>Continuar com o Google</span>
                    </button>

                    <div className="relative my-4">
                      <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-white/10"></div>
                      </div>
                      <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-stone-950 px-3 text-zinc-500 font-mono text-[10px] tracking-wider">
                          ou com e-mail e senha
                        </span>
                      </div>
                    </div>
                  </div>

                  <form onSubmit={isRegistering ? handleRegister : handleLogin} className="space-y-4 text-left">
                    {isRegistering && (
                      <div>
                        <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                          Nome Completo / Produtora *
                        </label>
                        <input
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Ex: Ana Souza Fotografia"
                          className="w-full bg-stone-900 border border-white/10 px-4 py-2.5 rounded text-xs text-white focus:outline-none focus:border-brand-red"
                        />
                      </div>
                    )}

                    <div>
                      <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                        E-mail *
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="seu@email.com"
                        className="w-full bg-stone-900 border border-white/10 px-4 py-2.5 rounded text-xs text-white focus:outline-none focus:border-brand-red"
                      />
                    </div>

                    <div>
                      <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                        Senha *
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full bg-stone-900 border border-white/10 pl-4 pr-10 py-2.5 rounded text-xs text-white focus:outline-none focus:border-brand-red"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white p-1 cursor-pointer"
                          title={showPassword ? "Ocultar senha" : "Ver senha"}
                        >
                          {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>

                    {!isRegistering && (
                      <div className="flex items-center justify-end text-[11px] pt-1 pb-1">
                        <button
                          type="button"
                          onClick={handleResetPassword}
                          className="text-zinc-400 hover:text-brand-red font-mono underline transition-colors cursor-pointer"
                        >
                          Esqueci minha senha
                        </button>
                      </div>
                    )}

                    {isRegistering && (
                      <div>
                        <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                          Confirmar Senha *
                        </label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? "text" : "password"}
                            required
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="••••••••"
                            className={`w-full bg-stone-900 border pl-4 pr-10 py-2.5 rounded text-xs text-white focus:outline-none ${
                              confirmPassword && confirmPassword !== password
                                ? "border-red-500"
                                : "border-white/10 focus:border-brand-red"
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white p-1 cursor-pointer"
                            title={showConfirmPassword ? "Ocultar senha" : "Ver senha"}
                          >
                            {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        {confirmPassword && confirmPassword !== password && (
                          <p className="text-red-400 text-[10px] font-mono mt-1">
                            ⚠️ As senhas não coincidem.
                          </p>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={authLoading}
                      className="w-full bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-widest py-3 rounded font-bold transition-all cursor-pointer"
                    >
                      {authLoading ? "Aguarde..." : isRegistering ? "Concluir Cadastro" : "Acessar Painel"}
                    </button>
                  </form>

                  <div className="pt-4 border-t border-white/5 text-xs text-zinc-400 space-y-2">
                    <p>
                      {isRegistering ? "Já tem uma conta?" : "Ainda não tem conta?"}{" "}
                      <button
                        type="button"
                        onClick={() => { setIsRegistering(!isRegistering); setAuthError(""); setAuthSuccess(""); }}
                        className="text-white font-bold underline hover:text-brand-red transition-colors cursor-pointer"
                      >
                        {isRegistering ? "Faça login" : "Cadastre-se aqui"}
                      </button>
                    </p>
                  </div>
                </div>
              ) : (
                /* AUTHENTICATED PANEL */
                <div className="flex-1 flex flex-col lg:flex-row h-full overflow-hidden">
                  
                  {/* UNIFIED CLEAN SIDEBAR NAVIGATION (Client & Admin) */}
                  {role === "client" ? (
                    <aside
                      aria-label="Menu do Cliente"
                      className="lg:w-60 shrink-0 bg-stone-950/95 border-b lg:border-b-0 lg:border-r border-white/10 lg:overflow-y-auto"
                    >
                      {(() => {
                        const clientNavItems = [
                          { id: "bookings", label: "Minhas Locações", icon: Calendar, badge: myBookings.length },
                          { id: "client-rewards", label: "Indique & Fidelidade", icon: Award, badge: myRewardCoupons.filter((c) => c.active && !c.used).length },
                          { id: "client-media", label: "Fotos & Vídeos", icon: ImageIcon, badge: spacePhotos.length },
                          { id: "client-rules", label: "Regras de Uso", icon: Shield },
                          { id: "chat", label: "Chat Suporte", icon: MessageSquare },
                          { id: "write-testimonial", label: "Avaliar Estúdio", icon: Star },
                          { id: "profile", label: "Meu Perfil", icon: User },
                        ];

                        return (
                          <>
                            {/* Desktop Client Sidebar */}
                            <nav className="hidden lg:flex flex-col gap-5 p-4 h-full">
                              <div className="space-y-1">
                                <p className="px-3 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 font-semibold mb-1.5">
                                  Minha Conta
                                </p>
                                {clientNavItems.map((item) => {
                                  const Icon = item.icon;
                                  const active = activeTab === item.id;
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      onClick={() => setActiveTab(item.id)}
                                      className={cn(
                                        "w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer text-left",
                                        active
                                          ? "bg-brand-red/15 text-white border border-brand-red/30 shadow-sm"
                                          : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                                      )}
                                    >
                                      <span className="flex items-center gap-2.5 truncate">
                                        <Icon size={15} className={active ? "text-brand-red shrink-0" : "text-zinc-500 shrink-0"} />
                                        <span className="truncate">{item.label}</span>
                                      </span>
                                      {typeof item.badge === "number" && (
                                        <span
                                          className={cn(
                                            "text-[10px] font-mono px-1.5 py-0.5 rounded-full shrink-0",
                                            active ? "bg-brand-red/30 text-white" : "bg-white/5 text-zinc-400"
                                          )}
                                        >
                                          {item.badge}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="mt-auto pt-4 border-t border-white/10">
                                <a
                                  href="#reservar"
                                  onClick={onClose}
                                  className="w-full flex items-center justify-center gap-2 bg-brand-red hover:bg-red-600 text-white text-xs font-semibold py-2.5 px-3 rounded-lg transition-colors shadow-sm"
                                >
                                  <Plus size={14} />
                                  <span>Nova Reserva</span>
                                </a>
                              </div>
                            </nav>

                            {/* Mobile Client Pills */}
                            <nav className="flex lg:hidden items-center gap-1.5 p-2.5 overflow-x-auto scrollbar-none">
                              {clientNavItems.map((item) => {
                                const Icon = item.icon;
                                const active = activeTab === item.id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => setActiveTab(item.id)}
                                    className={cn(
                                      "flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer",
                                      active
                                        ? "bg-brand-red text-white shadow-sm"
                                        : "bg-stone-900 text-zinc-400 hover:text-white border border-white/5"
                                    )}
                                  >
                                    <Icon size={13} />
                                    <span>{item.label}</span>
                                    {typeof item.badge === "number" && (
                                      <span className="text-[10px] font-mono opacity-80">({item.badge})</span>
                                    )}
                                  </button>
                                );
                              })}
                            </nav>
                          </>
                        );
                      })()}
                    </aside>
                  ) : (
                    /* CLEAN, GROUPED ADMIN SIDEBAR (Desktop) / COMPACT PILLS (Mobile) */
                    <aside
                      aria-label="Menu Administrativo"
                      className="lg:w-64 shrink-0 bg-stone-950/95 border-b lg:border-b-0 lg:border-r border-white/10 lg:overflow-y-auto"
                    >
                      {(() => {
                        const adminNavGroups = [
                          {
                            label: "Operação",
                            items: [
                              { id: "admin-bookings", label: "Gerenciamento de Locações", icon: Calendar, badge: allBookings.length },
                              { id: "admin-analytics", label: "Métricas & Relatórios", icon: BarChart2 },
                              { id: "admin-coupons", label: "Cupons & Promoções", icon: Sparkles, badge: couponsList.filter((c) => c.active).length },
                              { id: "admin-users", label: "Clientes & Fotógrafos", icon: Users, badge: adminMessagesUsers.length },
                              { id: "admin-chat", label: "Mensagens", icon: MessageSquare },
                            ],
                          },
                          {
                            label: "Conteúdo do Site",
                            items: [
                              { id: "admin-branding", label: "Logo & Favicon", icon: ImageIcon },
                              { id: "admin-spaces", label: "Nosso Espaço", icon: Layers },
                              { id: "admin-hero", label: "Banner & Vídeos", icon: Video },
                              { id: "admin-plans", label: "Planos Coworking", icon: CreditCard },
                              { id: "admin-simulator", label: "Simulador & Ativos", icon: Sliders },
                              { id: "admin-testimonials", label: "Depoimentos", icon: Star },
                            ],
                          },
                          {
                            label: "Crescimento & Sistema",
                            items: [
                              { id: "admin-seo-marketing", label: "SEO & Marketing", icon: Search },
                              { id: "admin-logs", label: "Segurança & Backups", icon: ShieldAlert },
                            ],
                          },
                        ];

                        const isItemActive = (id: string) => {
                          if (id === "admin-seo-marketing") {
                            return activeTab === "admin-seo-marketing" || activeTab === "admin-seo" || activeTab === "admin-marketing";
                          }
                          return activeTab === id;
                        };

                        return (
                          <>
                            {/* Desktop Vertical Sidebar */}
                            <nav className="hidden lg:flex flex-col gap-5 p-4">
                              {adminNavGroups.map((group) => (
                                <div key={group.label} className="space-y-1">
                                  <p className="px-3 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 font-semibold mb-1.5">
                                    {group.label}
                                  </p>
                                  {group.items.map((item) => {
                                    const Icon = item.icon;
                                    const active = isItemActive(item.id);
                                    return (
                                      <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => {
                                          setActiveTab(item.id);
                                          if (item.id === "admin-bookings") setBookingsSubTab("bookings");
                                          if (item.id === "admin-analytics") setBookingsSubTab("analytics");
                                        }}
                                        className={cn(
                                          "w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer text-left",
                                          active
                                            ? "bg-brand-red/15 text-white border border-brand-red/30 shadow-sm"
                                            : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                                        )}
                                      >
                                        <span className="flex items-center gap-2.5 truncate">
                                          <Icon size={15} className={active ? "text-brand-red shrink-0" : "text-zinc-500 shrink-0"} />
                                          <span className="truncate">{item.label}</span>
                                        </span>
                                        {typeof item.badge === "number" && (
                                          <span
                                            className={cn(
                                              "text-[10px] font-mono px-1.5 py-0.5 rounded-full shrink-0",
                                              active ? "bg-brand-red/30 text-white" : "bg-white/5 text-zinc-400"
                                            )}
                                          >
                                            {item.badge}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              ))}
                            </nav>

                            {/* Mobile / Tablet Compact Horizontal Bar */}
                            <nav className="flex lg:hidden items-center gap-1.5 p-2.5 overflow-x-auto scrollbar-none">
                              {adminNavGroups.flatMap((g) => g.items).map((item) => {
                                const Icon = item.icon;
                                const active = isItemActive(item.id);
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setActiveTab(item.id);
                                      if (item.id === "admin-bookings") setBookingsSubTab("bookings");
                                      if (item.id === "admin-analytics") setBookingsSubTab("analytics");
                                    }}
                                    className={cn(
                                      "flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer",
                                      active
                                        ? "bg-brand-red text-white shadow-sm"
                                        : "bg-stone-900 text-zinc-400 hover:text-white border border-white/5"
                                    )}
                                  >
                                    <Icon size={13} />
                                    <span>{item.label}</span>
                                    {typeof item.badge === "number" && (
                                      <span className="text-[10px] font-mono opacity-80">({item.badge})</span>
                                    )}
                                  </button>
                                );
                              })}
                            </nav>
                          </>
                        );
                      })()}
                    </aside>
                  )}

                  {/* TAB CONTENTS */}
                  <div className={cn("flex-1 p-4 sm:p-6 overflow-y-auto space-y-6", role === "admin" ? "pb-24 lg:pb-6" : "")}>
                    {role === "admin" && <AdminPushBanner />}
                    
                    {/* CLIENT: MY BOOKINGS & SIGNED CONTRACT */}
                    {activeTab === "bookings" && (
                      <div className="space-y-5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
                          <div>
                            <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                              <Calendar size={18} className="text-brand-red" />
                              Minhas Locações
                            </h5>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Exibindo da última reserva feita até a mais antiga ({myBookings.length} registradas)
                            </p>
                          </div>
                          <a
                            href="#reservar"
                            onClick={onClose}
                            className="inline-flex items-center gap-1.5 bg-brand-red hover:bg-red-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition-colors self-start sm:self-auto"
                          >
                            <Plus size={14} />
                            <span>Nova Reserva</span>
                          </a>
                        </div>

                        {/* Client 30-day Cancellation Credit Wallet */}
                        {(() => {
                          const myActiveCredits = getClientActiveCredits(clientCredits, user?.email);
                          if (myActiveCredits.length === 0) return null;
                          const totalAvail = myActiveCredits.reduce((sum, c) => sum + (c.amount || 0), 0);
                          return (
                            <div className="bg-emerald-950/35 border border-emerald-500/40 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="space-y-1">
                                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-400 block">
                                  💳 Carteira de Saldo de Reserva (Válido por 30 dias)
                                </span>
                                <p className="text-sm text-white font-semibold font-mono tabular-nums">
                                  Você possui R$ {totalAvail.toFixed(2).replace(".", ",")} disponíveis para sua próxima locação
                                </p>
                                <div className="flex flex-wrap gap-2 text-[10px] font-mono text-emerald-300/80">
                                  {myActiveCredits.map((c) => (
                                    <span key={c.id} className="bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded">
                                      {c.id}: R$ {c.amount} · vence em {getCreditDaysRemaining(c)} dia(s)
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <a
                                href="#reservar"
                                onClick={onClose}
                                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg shrink-0 text-center transition-colors"
                              >
                                Usar Saldo Agora
                              </a>
                            </div>
                          );
                        })()}

                        {myBookings.length === 0 ? (
                          <div className="text-center py-12 bg-stone-900/70 border border-white/5 rounded-xl p-6 space-y-3">
                            <Calendar size={28} className="mx-auto text-zinc-600" />
                            <p className="text-zinc-400 text-xs">Você ainda não realizou agendamentos.</p>
                            <a href="#reservar" onClick={onClose} className="inline-block bg-brand-red hover:bg-red-600 text-white font-mono text-[11px] uppercase px-4 py-2.5 rounded-lg font-bold transition-colors">
                              Simular Reserva Agora
                            </a>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {myBookings.map((b) => {
                              const dayBadge = getBookingDayBadge(b.date);
                              return (
                                <div key={b.id} className="bg-stone-900/90 border border-white/10 hover:border-white/20 p-4 sm:p-5 rounded-xl space-y-4 transition-colors">
                                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-white/5 pb-3.5">
                                    <div className="flex items-start gap-3.5 min-w-0">
                                      <div className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-center shrink-0 min-w-[96px]">
                                        <span className="text-[10px] font-mono uppercase text-zinc-500 block">Data</span>
                                        <span className="text-xs font-mono font-bold text-white block mt-0.5">
                                          {formatBookingDateBr(b.date)}
                                        </span>
                                        <span className="text-[10px] font-mono text-brand-red block mt-0.5">
                                          {b.timeSlot || "-"}
                                        </span>
                                      </div>

                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="font-mono text-[10px] bg-white/5 text-zinc-300 px-2 py-0.5 rounded font-semibold">
                                            #{b.id}
                                          </span>
                                          {dayBadge && (
                                            <span className={cn("font-mono text-[9px] px-2 py-0.5 rounded border font-bold uppercase", dayBadge.className)}>
                                              {dayBadge.label}
                                            </span>
                                          )}
                                          <span className={cn(
                                            "font-mono text-[10px] uppercase px-2 py-0.5 rounded font-bold",
                                            b.status === "Reservada"
                                              ? "bg-emerald-500/15 text-emerald-300"
                                              : b.status === "Cancelada"
                                              ? "bg-red-500/15 text-red-300"
                                              : "bg-amber-500/15 text-amber-300"
                                          )}>
                                            {b.status}
                                          </span>
                                        </div>
                                        <h6 className="font-semibold text-sm text-white mt-1.5">{b.spaceName}</h6>
                                        <p className="text-zinc-400 text-xs font-mono mt-0.5">
                                          Duração: {b.durationHours}h • Sinal: {b.depositPaid ? "✅ Pago" : "⏳ Pendente"}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="text-left sm:text-right shrink-0">
                                      <span className="text-[10px] font-mono text-zinc-500 uppercase block">Total</span>
                                      <p className="text-white font-mono font-bold text-lg">
                                        R$ {(b.totalPrice || 0).toFixed(2).replace(".", ",")}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => { setContractBooking(b); setIsContractOpen(true); }}
                                        className="bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10 text-[11px] font-medium px-3 py-2 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                        title="Baixar ou visualizar contrato e dados da reserva em PDF"
                                      >
                                        <FileText size={13} className="text-emerald-400" />
                                        <span>Contrato PDF</span>
                                      </button>

                                      <a
                                        href={buildGoogleCalendarUrl(b)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-medium px-3 py-2 rounded-lg flex items-center gap-1.5 transition-colors"
                                        title="Salvar no Google Agenda"
                                      >
                                        <Calendar size={13} />
                                        <span>Google Agenda</span>
                                      </a>

                                      <a
                                        href={`https://wa.me/5511961959349?text=${encodeURIComponent(`Olá! Fiz a reserva #${b.id} no ${b.spaceName} para o dia ${formatBookingDateBr(b.date)} (${b.timeSlot}). Gostaria de confirmar meu agendamento.`)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                      >
                                        <MessageSquare size={13} />
                                        <span>WhatsApp</span>
                                      </a>

                                      {b.status !== "Cancelada" && b.status !== "Concluída" && !b.depositPaid && (
                                        <button
                                          type="button"
                                          onClick={() => handleCancelBooking(b.id, b.clientName)}
                                          className="bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-medium px-3 py-2 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                        >
                                          <AlertTriangle size={13} />
                                          <span>Cancelar</span>
                                        </button>
                                      )}
                                    </div>

                                    {!b.depositPaid && b.status !== "Cancelada" ? (
                                      <a
                                        href="https://checkout.infinitepay.io/daluz_jef/mHOzh5edeU"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="bg-brand-red hover:bg-red-600 text-white text-[11px] font-semibold px-3.5 py-2 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 shadow-sm"
                                      >
                                        <CreditCard size={13} />
                                        <span>Pagar Sinal R$ 100</span>
                                      </a>
                                    ) : b.depositPaid ? (
                                      <span className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5">
                                        <CheckCircle2 size={13} />
                                        <span>Sinal Pago</span>
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* CLIENT: INDIQUE E GANHE + FIDELIDADE 10H */}
                    {activeTab === "client-rewards" && (() => {
                      const loyalty = computeLoyaltyProgress(myBookings);
                      const myEmailLower = (user?.email || "").toLowerCase().trim();
                      const fallbackCoupons: RewardCouponRecord[] = couponsList
                        .filter(
                          (gc) =>
                            (gc.source === "referral" || gc.source === "loyalty_10h") &&
                            (gc.userId === user?.uid || (gc.userEmail || "").toLowerCase() === myEmailLower)
                        )
                        .map((gc) => ({
                          id: gc.code,
                          code: gc.code,
                          userId: gc.userId || user?.uid || "",
                          userEmail: gc.userEmail || myEmailLower,
                          userName: profileName || "",
                          source: gc.source === "referral" ? "referral" : "loyalty_10h",
                          value: gc.value,
                          label: gc.label,
                          active: gc.active,
                          createdAt: "",
                        }));
                      const mergedRewardCoupons = [
                        ...myRewardCoupons,
                        ...fallbackCoupons.filter((fc) => !myRewardCoupons.some((rc) => rc.code === fc.code)),
                      ];
                      return (
                        <div className="space-y-6 max-w-4xl">
                          <div className="border-b border-white/10 pb-4">
                            <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                              <Award size={18} className="text-brand-red" />
                              Promoções: Fidelidade 10h & Indique e Ganhe
                            </h5>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Acompanhe suas horas acumuladas para ganhar 1h grátis a cada 10h e indique amigos para ganhar +1h grátis!
                            </p>
                          </div>

                          {/* PROMOÇÃO 2: BARRA DE PROGRESSO 1H FREE A CADA 10H */}
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <span className="text-[10px] font-mono uppercase tracking-widest text-amber-400 font-bold block">
                                  Programa de Fidelidade
                                </span>
                                <h6 className="font-display font-bold text-base text-white">
                                  1 Hora Grátis a cada 10 Horas de Locação
                                </h6>
                              </div>
                              <div className="text-left sm:text-right">
                                <span className="font-mono text-xl font-black text-white">
                                  {loyalty.currentCycleHours}h <span className="text-zinc-500 text-xs font-normal">/ 10h</span>
                                </span>
                                <span className="block text-[10px] font-mono text-zinc-400">
                                  Total acumulado: {loyalty.totalHours}h ({loyalty.earnedCycles} {loyalty.earnedCycles === 1 ? "prêmio atingido" : "prêmios atingidos"})
                                </span>
                              </div>
                            </div>

                            {/* Visual Progress Bar */}
                            <div className="space-y-1.5">
                              <div className="w-full h-3.5 bg-stone-950 rounded-full overflow-hidden border border-white/10 p-0.5">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-brand-red via-amber-500 to-emerald-400 transition-all duration-500"
                                  style={{ width: `${Math.max(loyalty.progressPercent, loyalty.currentCycleHours > 0 ? 8 : 0)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                                <span>0h</span>
                                <span className="text-emerald-400 font-semibold">
                                  {loyalty.remainingHours === 10 && loyalty.totalHours > 0
                                    ? "🎉 Marco de 10h atingido! Novo ciclo iniciado."
                                    : `Faltam ${loyalty.remainingHours}h para sua próxima 1h grátis!`}
                                </span>
                                <span>10h (🎁 1h Free)</span>
                              </div>
                            </div>
                          </div>

                          {/* MEUS CUPONS DE 1H GRÁTIS LIBERADOS */}
                          <div className="bg-stone-900 border border-emerald-500/20 rounded-xl p-5 space-y-3">
                            <h6 className="text-xs font-mono uppercase tracking-widest text-emerald-400 font-bold flex items-center gap-2">
                              <Sparkles size={14} />
                              Meus Cupons de 1h Grátis Liberados ({mergedRewardCoupons.length})
                            </h6>
                            {mergedRewardCoupons.length === 0 ? (
                              <p className="text-xs text-zinc-400">
                                Você ainda não possui cupons liberados. Acumule 10h de locação ou indique um amigo abaixo para ganhar 1h grátis (R$ 100,00 OFF)!
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {mergedRewardCoupons.map((rc) => (
                                  <div key={rc.id} className="bg-stone-950 border border-emerald-500/30 rounded-lg p-3.5 flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <span className="font-mono text-sm font-black text-white block">{rc.code}</span>
                                      <span className="text-[11px] text-emerald-400 block truncate">{rc.label}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(rc.code);
                                        setCopiedMediaUrl(rc.code);
                                        setTimeout(() => setCopiedMediaUrl(null), 2000);
                                      }}
                                      className="bg-brand-red hover:bg-red-600 text-white text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer shrink-0"
                                    >
                                      {copiedMediaUrl === rc.code ? "✓ Copiado" : "Copiar"}
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* PROMOÇÃO 1: INDIQUE E GANHE */}
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4">
                            <div>
                              <span className="text-[10px] font-mono uppercase tracking-widest text-brand-red font-bold block">
                                Indique e Ganhe
                              </span>
                              <h6 className="font-display font-bold text-base text-white">
                                Indique um Amigo e Ganhe 1 Hora Grátis
                              </h6>
                              <p className="text-xs text-zinc-400 mt-1">
                                Cadastre o e-mail do seu amigo abaixo. Assim que ele fizer a <strong>primeira reserva</strong> usando esse e-mail, você recebe automaticamente um cupom de <strong>1 hora grátis (R$ 100,00 OFF)</strong> no seu e-mail e aqui no painel!
                              </p>
                            </div>

                            {referralMsg && (
                              <div className="bg-stone-950 border border-white/10 rounded-lg p-3 text-xs text-zinc-200">
                                {referralMsg}
                              </div>
                            )}

                            <form onSubmit={handleCreateReferral} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="email"
                                required
                                value={friendEmailInput}
                                onChange={(e) => setFriendEmailInput(e.target.value)}
                                placeholder="E-mail do amigo *"
                                className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2.5 text-xs text-white focus:outline-none focus:border-brand-red"
                              />
                              <input
                                type="text"
                                value={friendNameInput}
                                onChange={(e) => setFriendNameInput(e.target.value)}
                                placeholder="Nome do amigo (opcional)"
                                className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2.5 text-xs text-white focus:outline-none focus:border-brand-red"
                              />
                              <button
                                type="submit"
                                disabled={referralSubmitting}
                                className="bg-brand-red hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-lg cursor-pointer transition-colors"
                              >
                                {referralSubmitting ? "Registrando..." : "Indicar Amigo"}
                              </button>
                            </form>

                            {myReferrals.length > 0 && (
                              <div className="space-y-2 pt-2 border-t border-white/5">
                                <span className="text-[10px] font-mono uppercase text-zinc-500 block">
                                  Suas Indicações ({myReferrals.length})
                                </span>
                                {myReferrals.map((r) => (
                                  <div key={r.id} className="bg-stone-950 border border-white/5 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                    <div>
                                      <span className="text-white font-medium">{r.friendEmail}</span>
                                      {r.friendName && <span className="text-zinc-500 ml-2">({r.friendName})</span>}
                                    </div>
                                    <span className={cn(
                                      "font-mono text-[10px] px-2.5 py-1 rounded font-bold w-fit",
                                      r.status === "rewarded"
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : "bg-amber-500/15 text-amber-300"
                                    )}>
                                      {r.status === "rewarded"
                                        ? `✅ Cupom Liberado: ${r.rewardCouponCode}`
                                        : "⏳ Aguardando 1ª reserva do amigo"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* CLIENT: FOTOS & VÍDEOS DO ESTÚDIO (PARA ENVIAR AOS CLIENTES) */}
                    {activeTab === "client-media" && (
                      <div className="space-y-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
                          <div>
                            <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                              <ImageIcon size={18} className="text-brand-red" />
                              Fotos & Vídeos Oficiais do Estúdio
                            </h5>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Baixe as fotos ou compartilhe os vídeos do estúdio diretamente com seus clientes e produtores.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={downloadingAllPhotos || spacePhotos.length === 0}
                            onClick={handleDownloadAllPhotos}
                            className="inline-flex items-center gap-2 bg-brand-red hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors cursor-pointer self-start sm:self-auto shadow-sm"
                          >
                            <Download size={14} />
                            <span>{downloadingAllPhotos ? "Baixando fotos..." : `Baixar Todas as Fotos (${spacePhotos.length})`}</span>
                          </button>
                        </div>

                        {/* Studio Videos Section */}
                        {Array.isArray(conceptSettings.videoUrls) && conceptSettings.videoUrls.length > 0 && (
                          <div className="space-y-3">
                            <h6 className="font-mono text-[11px] uppercase tracking-widest text-amber-400 font-bold flex items-center gap-2">
                              <Video size={14} />
                              Vídeos do Estúdio ({conceptSettings.videoUrls.length})
                            </h6>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              {conceptSettings.videoUrls.map((vUrl: string, vIdx: number) => {
                                const embedUrl = formatVideoEmbedUrl(vUrl);
                                return (
                                  <div key={vIdx} className="bg-stone-900 border border-white/10 rounded-xl overflow-hidden flex flex-col">
                                    <div className="aspect-video bg-black">
                                      <iframe
                                        src={embedUrl}
                                        title={`Vídeo do Estúdio ${vIdx + 1}`}
                                        className="w-full h-full border-0"
                                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                        allowFullScreen
                                      />
                                    </div>
                                    <div className="p-3 flex items-center justify-between gap-2 bg-stone-950/60">
                                      <span className="text-xs font-medium text-zinc-200 truncate">
                                        Tour & Estrutura • Vídeo {vIdx + 1}
                                      </span>
                                      <div className="flex items-center gap-2 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            navigator.clipboard.writeText(vUrl);
                                            setCopiedMediaUrl(vUrl);
                                            setTimeout(() => setCopiedMediaUrl(null), 2000);
                                          }}
                                          className="bg-stone-800 hover:bg-stone-700 text-zinc-200 text-[11px] px-2.5 py-1.5 rounded-md cursor-pointer transition-colors"
                                        >
                                          {copiedMediaUrl === vUrl ? "✓ Copiado" : "Copiar Link"}
                                        </button>
                                        <a
                                          href={`https://wa.me/?text=${encodeURIComponent(`Confira o vídeo do Triângulo Estúdio (Centro de SP): ${vUrl}`)}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold px-2.5 py-1.5 rounded-md transition-colors"
                                        >
                                          WhatsApp
                                        </a>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Studio Photos Grid */}
                        <div className="space-y-3">
                          <h6 className="font-mono text-[11px] uppercase tracking-widest text-zinc-400 font-bold flex items-center gap-2">
                            <Camera size={14} className="text-brand-red" />
                            Galeria de Fotos em Alta Qualidade ({spacePhotos.length})
                          </h6>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                            {spacePhotos.map((photo, idx) => (
                              <div key={idx} className="bg-stone-900 border border-white/10 rounded-xl overflow-hidden group flex flex-col">
                                <div className="aspect-[4/3] bg-stone-950 overflow-hidden relative">
                                  <img
                                    src={photo.url}
                                    alt={photo.caption || `Foto ${idx + 1} do Triângulo Estúdio`}
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                  />
                                </div>
                                <div className="p-2.5 flex items-center justify-between gap-2 mt-auto">
                                  <span className="text-[11px] text-zinc-300 truncate" title={photo.caption}>
                                    {photo.caption || `Foto ${idx + 1}`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadSinglePhoto(photo.url, idx, photo.caption)}
                                    className="bg-stone-800 hover:bg-brand-red text-white p-1.5 rounded-md transition-colors cursor-pointer shrink-0"
                                    title="Baixar esta foto"
                                  >
                                    <Download size={13} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CLIENT: REGRAS DE USO DO ESPAÇO */}
                    {activeTab === "client-rules" && (
                      <div className="space-y-5 max-w-3xl">
                        <div className="border-b border-white/10 pb-4">
                          <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                            <Shield size={18} className="text-brand-red" />
                            Regras de Uso do Triângulo Estúdio
                          </h5>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            Leia atentamente antes da sua sessão para garantir uma produção tranquila e sem imprevistos.
                          </p>
                        </div>

                        {/* DESTAQUE OBRIGATÓRIO: PONTUALIDADE E ATRASOS */}
                        <div className="bg-red-950/50 border-2 border-brand-red/70 rounded-xl p-5 space-y-2 shadow-lg">
                          <div className="flex items-center gap-2 text-brand-red font-mono text-xs uppercase font-bold tracking-wider">
                            <AlertTriangle size={18} />
                            <span>Regra Importante — Horário & Atrasos</span>
                          </div>
                          <p className="text-sm text-white font-semibold leading-relaxed">
                            O horário da locação conta rigorosamente a partir do horário agendado. Atrasos na chegada do cliente, modelos ou equipe NÃO serão descontados nem compensados ao final do período contratado.
                          </p>
                          <p className="text-xs text-red-200/80 leading-relaxed">
                            Recomendamos chegar com 10 minutos de antecedência para conferência de portaria e aproveitamento total do seu tempo no estúdio.
                          </p>
                        </div>

                        {/* DESTAQUE OBRIGATÓRIO: REMARCAÇÃO (48H / 30 DIAS) E CANCELAMENTO */}
                        <div className="bg-amber-950/35 border-2 border-amber-500/50 rounded-xl p-5 space-y-2.5 shadow-lg">
                          <div className="flex items-center gap-2 text-amber-400 font-mono text-xs uppercase font-bold tracking-wider">
                            <Calendar size={17} strokeWidth={1.75} aria-hidden="true" />
                            <span>Regra de Remarcação (48h / 30 dias) & Cancelamento</span>
                          </div>
                          <ul className="space-y-1.5 text-xs sm:text-sm text-zinc-200 leading-relaxed">
                            <li>
                              • <strong className="text-white">Remarcação (antecedência mínima de 48h):</strong> só pode ser solicitada até <strong>48 horas antes</strong> da data agendada. Fora desse prazo, <strong>perde-se o valor pago na reserva (sinal)</strong>.
                            </li>
                            <li>
                              • <strong className="text-white">Prazo de 30 dias para remarcação:</strong> a nova data deve ser escolhida e utilizada dentro de um período máximo de <strong>30 dias</strong>.
                            </li>
                            <li>
                              • <strong className="text-white">Cancelamento sem restituição:</strong> cancelamentos de data <strong>não restituem</strong> o valor da reserva; o valor pago fica disponível como <strong>saldo/crédito válido por 30 dias</strong> (desde que avisado com 48h de antecedência).
                            </li>
                          </ul>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-4 space-y-1.5">
                            <h6 className="text-xs font-bold text-white uppercase font-mono">1. Privacidade & Exclusividade</h6>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              Os 90m² do estúdio (fundo infinito, quarto cênico, varanda, banheiro e copa) ficam reservados exclusivamente para sua produção durante o período contratado.
                            </p>
                          </div>
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-4 space-y-1.5">
                            <h6 className="text-xs font-bold text-white uppercase font-mono">2. Sinal de Reserva & Crédito</h6>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              A data é garantida mediante sinal de R$ 100,00. Não há estorno em caso de cancelamento — o valor permanece como saldo por 30 dias para reagendamento (respeitando 48h de antecedência).
                            </p>
                          </div>
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-4 space-y-1.5">
                            <h6 className="text-xs font-bold text-white uppercase font-mono">3. Cuidado com Fundo Infinito & Equipamentos</h6>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              Proteja solados de calçados ao pisar no ciclorama branco e utilize as tochas Godox e cenários com zelo. Danos materiais são de responsabilidade do locatário.
                            </p>
                          </div>
                          <div className="bg-stone-900 border border-white/10 rounded-xl p-4 space-y-1.5">
                            <h6 className="text-xs font-bold text-white uppercase font-mono">4. Encerramento & Capacidade</h6>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              O estúdio suporta até 15 pessoas simultaneamente. A desmontagem e liberação do espaço devem ocorrer dentro do horário contratado.
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 flex flex-wrap gap-3">
                          <a
                            href="https://triangulofotoclub.com.br/locacao/estudio/pdf%20locac%CC%A7a%CC%83o.pdf"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 bg-stone-800 hover:bg-stone-700 text-white border border-white/10 text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors"
                          >
                            <FileText size={14} className="text-emerald-400" />
                            <span>Abrir Manual Completo do Estúdio (PDF)</span>
                          </a>
                          <a
                            href="#reservar"
                            onClick={onClose}
                            className="inline-flex items-center gap-2 bg-brand-red hover:bg-red-600 text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors"
                          >
                            <Calendar size={14} />
                            <span>Fazer Novo Agendamento</span>
                          </a>
                        </div>
                      </div>
                    )}

                    {/* ADMIN: GERENCIAMENTO DE LOGO & FAVICON */}
                    {activeTab === "admin-branding" && (
                      <form onSubmit={handleSaveBranding} className="space-y-6 max-w-3xl">
                        <div className="border-b border-white/10 pb-4">
                          <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                            <ImageIcon size={18} className="text-brand-red" />
                            Gerenciamento de Logo & Favicon
                          </h5>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            Atualize a logo principal do site, a logo usada no Contrato de Locação em PDF e o favicon exibido na aba do navegador.
                          </p>
                        </div>

                        {brandingSaveMsg && (
                          <div className="bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 p-3 rounded-lg text-xs font-medium">
                            {brandingSaveMsg}
                          </div>
                        )}

                        {/* Logo Principal */}
                        <div className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4">
                          <div className="flex items-center justify-between gap-4">
                            <div>
                              <h6 className="text-xs font-bold text-white uppercase font-mono">Logo Principal (Navbar & Rodapé)</h6>
                              <p className="text-[11px] text-zinc-400">Recomendado PNG/WebP transparente.</p>
                            </div>
                            <div className="bg-stone-950 border border-white/10 rounded-lg p-2.5 h-14 min-w-[80px] flex items-center justify-center">
                              <img src={brandingSettings.logoUrl} alt="Prévia Logo" className="max-h-10 w-auto object-contain" />
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={brandingSettings.logoUrl}
                              onChange={(e) => setBrandingSettings({ ...brandingSettings, logoUrl: e.target.value })}
                              placeholder="https://... ou /api/media/..."
                              className="flex-1 bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono"
                            />
                            <label className="bg-stone-800 hover:bg-stone-700 text-white text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0">
                              <Upload size={14} />
                              <span>{isUploadingBranding === "logo" ? "Enviando..." : "Subir Logo"}</span>
                              <input
                                type="file"
                                accept="image/png,image/webp,image/jpeg"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  setIsUploadingBranding("logo");
                                  try {
                                    const opt = await processAndOptimizeImageFile(f, "logo");
                                    setBrandingSettings((prev) => ({ ...prev, logoUrl: opt.webpUrl }));
                                    showPanelToast(`Logo otimizada automaticamente (${opt.originalSizeKb} KB → ${opt.webpSizeKb} KB em WebP Retina).`, "success");
                                  } finally {
                                    setIsUploadingBranding(null);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>

                        {/* Logo do Contrato PDF */}
                        <div className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4">
                          <div className="flex items-center justify-between gap-4">
                            <div>
                              <h6 className="text-xs font-bold text-white uppercase font-mono">Logo do Contrato de Locação (Canto Superior Esquerdo)</h6>
                              <p className="text-[11px] text-zinc-400">Exibida no topo esquerdo do contrato e do PDF gerado.</p>
                            </div>
                            <div className="bg-stone-950 border border-white/10 rounded-lg p-2.5 h-14 min-w-[80px] flex items-center justify-center">
                              <img src={brandingSettings.contractLogoUrl || brandingSettings.logoUrl} alt="Prévia Logo Contrato" className="max-h-10 w-auto object-contain" />
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={brandingSettings.contractLogoUrl}
                              onChange={(e) => setBrandingSettings({ ...brandingSettings, contractLogoUrl: e.target.value })}
                              placeholder="https://... ou /api/media/..."
                              className="flex-1 bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono"
                            />
                            <label className="bg-stone-800 hover:bg-stone-700 text-white text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0">
                              <Upload size={14} />
                              <span>{isUploadingBranding === "contract" ? "Enviando..." : "Subir Logo PDF"}</span>
                              <input
                                type="file"
                                accept="image/png,image/webp,image/jpeg"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  setIsUploadingBranding("contract");
                                  try {
                                    const opt = await processAndOptimizeImageFile(f, "contract_logo");
                                    setBrandingSettings((prev) => ({ ...prev, contractLogoUrl: opt.webpUrl }));
                                    showPanelToast(`Logo do Contrato otimizada em PNG nítido (${opt.originalSizeKb} KB → ${opt.webpSizeKb} KB).`, "success");
                                  } finally {
                                    setIsUploadingBranding(null);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>

                        {/* Favicon do Site */}
                        <div className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div>
                              <h6 className="text-xs font-bold text-white uppercase font-mono">Favicon do Site (Ícone da Aba do Navegador)</h6>
                              <p className="text-[11px] text-zinc-400">O padrão preto (/favicon.svg) oferece alto contraste em abas claras e escuras.</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="bg-white border border-zinc-300 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5" title="Prévia em aba clara">
                                <img src={brandingSettings.faviconUrl} alt="Favicon claro" className="w-5 h-5 object-contain" />
                                <span className="text-[10px] text-zinc-800 font-medium">Aba Clara</span>
                              </div>
                              <div className="bg-zinc-900 border border-white/15 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5" title="Prévia em aba escura">
                                <img src={brandingSettings.faviconUrl} alt="Favicon escuro" className="w-5 h-5 object-contain" />
                                <span className="text-[10px] text-zinc-200 font-medium">Aba Escura</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={brandingSettings.faviconUrl}
                              onChange={(e) => setBrandingSettings({ ...brandingSettings, faviconUrl: e.target.value })}
                              placeholder="/favicon.svg ou URL de imagem"
                              className="flex-1 bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => setBrandingSettings((prev) => ({ ...prev, faviconUrl: "/favicon.svg" }))}
                              className="bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10 text-xs font-medium px-3 py-2 rounded-lg cursor-pointer shrink-0"
                            >
                              Usar Preto Padrão
                            </button>
                            <label className="bg-stone-800 hover:bg-stone-700 text-white text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0">
                              <Upload size={14} />
                              <span>{isUploadingBranding === "favicon" ? "Enviando..." : "Subir Favicon"}</span>
                              <input
                                type="file"
                                accept="image/png,image/webp,image/jpeg,image/x-icon"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  setIsUploadingBranding("favicon");
                                  try {
                                    const opt = await processAndOptimizeImageFile(f, "favicon");
                                    setBrandingSettings((prev) => ({
                                      ...prev,
                                      faviconUrl: opt.webpUrl,
                                      appleTouchIconUrl: opt.appleTouchUrl || opt.webpUrl,
                                    }));
                                    showPanelToast(`Favicon 1:1 otimizado (64×64 + 180×180 Apple Touch • ${opt.webpSizeKb} KB).`, "success");
                                  } finally {
                                    setIsUploadingBranding(null);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>

                        <button
                          type="submit"
                          className="bg-brand-red hover:bg-red-600 text-white font-semibold text-xs px-6 py-3 rounded-lg transition-colors cursor-pointer shadow-sm"
                        >
                          Salvar Logo & Favicon
                        </button>
                      </form>
                    )}

                    {/* CLIENT: WRITE TESTIMONIAL */}
                    {activeTab === "write-testimonial" && (
                      <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                        <div>
                          <h5 className="font-display font-bold text-sm uppercase tracking-wider text-amber-400 flex items-center gap-2">
                            <Star size={16} /> Avaliar e Escrever Depoimento pro Site
                          </h5>
                          <p className="text-zinc-400 text-xs font-sans mt-1">
                            Seu depoimento aparecerá na seção "Quem Faz Acontecer Conosco" na página principal do Estúdio Triângulo.
                          </p>

                          <div className="pt-2">
                            <a
                              href={marketingSettings.googleBusinessReviewUrl || DEFAULT_MARKETING_SETTINGS.googleBusinessReviewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => trackConversionEvent("google_review_from_panel")}
                              className="inline-flex items-center gap-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-300 px-4 py-2.5 rounded text-xs font-mono font-bold transition-all group"
                            >
                              <Star size={14} className="fill-amber-400 text-amber-400" />
                              <span>Avaliar o Estúdio no Google Meu Negócio ↗</span>
                            </a>
                          </div>
                        </div>

                        {testimonialSuccess && (
                          <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 p-3 rounded text-xs flex items-center gap-2">
                            <CheckCircle2 size={16} /> {testimonialSuccess}
                          </div>
                        )}

                        <form onSubmit={handleSubmitTestimonial} className="space-y-4">
                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                              Sua Nota / Estrelas (1 a 5)
                            </label>
                            <div className="flex items-center gap-2">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                  key={star}
                                  type="button"
                                  onClick={() => setTestimonialRating(star)}
                                  className="p-1 hover:scale-110 transition-transform cursor-pointer"
                                >
                                  <Star size={22} className={star <= testimonialRating ? "fill-amber-400 text-amber-400" : "text-zinc-600"} />
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                              Sua Especialidade / Cargo (ex: Fotógrafo de Moda, Diretor de Cena)
                            </label>
                            <input
                              type="text"
                              value={testimonialRole}
                              onChange={(e) => setTestimonialRole(e.target.value)}
                              placeholder="Ex: Fotógrafo Autoral & Publicitário"
                              className="w-full bg-stone-950 border border-white/10 px-4 py-2 rounded text-xs text-white focus:outline-none focus:border-amber-400"
                            />
                          </div>

                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest block mb-1">
                              Seu Depoimento sobre a experiência no Estúdio *
                            </label>
                            <textarea
                              required
                              rows={4}
                              value={testimonialQuote}
                              onChange={(e) => setTestimonialQuote(e.target.value)}
                              placeholder="Conte como foi sua produção, atendimento, infraestrutura ou iluminação do Triângulo..."
                              className="w-full bg-stone-950 border border-white/10 p-3 rounded text-xs text-white focus:outline-none focus:border-amber-400"
                            />
                          </div>

                          <button
                            type="submit"
                            disabled={testimonialLoading}
                            className="bg-amber-500 hover:bg-amber-600 text-black font-mono text-xs uppercase tracking-widest px-6 py-3 rounded font-bold transition-all cursor-pointer"
                          >
                            {testimonialLoading ? "Publicando..." : "Enviar Depoimento pro Site"}
                          </button>
                        </form>
                      </div>
                    )}

                    {/* CLIENT: PROFILE */}
                    {activeTab === "profile" && (
                      <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                        <div className="flex items-center justify-between border-b border-white/10 pb-4">
                          <div>
                            <h5 className="font-display font-bold text-xs uppercase tracking-wider text-white">Dados do Seu Perfil</h5>
                            <p className="text-zinc-400 text-xs mt-0.5">Gerencie suas informações pessoais e foto cadastrada no clube.</p>
                          </div>
                          <span className="font-mono text-[9px] bg-emerald-950 text-emerald-400 border border-emerald-500/30 px-2.5 py-1 rounded font-bold uppercase">
                            Firebase Storage Active
                          </span>
                        </div>

                        {/* Photo Upload to Firebase Storage */}
                        <div className="flex items-center gap-4 bg-stone-950 p-4 rounded border border-white/5">
                          <img 
                            src={profileAvatar || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=200"} 
                            alt="Avatar" 
                            className="w-16 h-16 rounded-full object-cover border-2 border-brand-red shrink-0" 
                          />
                          <div className="space-y-1">
                            <span className="text-xs font-mono text-zinc-300 font-bold block">Foto do Perfil / Avatar</span>
                            <p className="text-[10px] text-zinc-500 font-sans">
                              Envie sua foto diretamente para o Firebase Storage (Spark Gratuito).
                            </p>
                            <label className="inline-flex items-center gap-1.5 bg-stone-800 hover:bg-stone-700 text-white font-mono text-[10px] uppercase px-3 py-1.5 rounded font-bold cursor-pointer transition-colors mt-1">
                              <Upload size={12} className="text-brand-red" /> Alterar Foto
                              <input 
                                type="file" 
                                accept="image/*" 
                                className="hidden" 
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const url = await uploadFileToStorage(file, "avatars");
                                    setProfileAvatar(url);
                                    if (user) {
                                      await updateDoc(doc(db, "users", user.uid), { avatarUrl: url });
                                    }
                                    alert("Foto do perfil atualizada com sucesso no Firebase Storage!");
                                  } catch (err: any) {
                                    alert("Erro ao enviar foto: " + err.message);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                          <div className="bg-stone-950 p-3 rounded border border-white/5">
                            <span className="text-[10px] font-mono text-zinc-500 uppercase block">Nome Completo</span>
                            <strong className="text-white font-mono text-sm">{profileName}</strong>
                          </div>
                          <div className="bg-stone-950 p-3 rounded border border-white/5">
                            <span className="text-[10px] font-mono text-zinc-500 uppercase block">E-mail de Acesso</span>
                            <strong className="text-white font-mono text-sm">{user.email}</strong>
                          </div>
                          <div className="bg-stone-950 p-3 rounded border border-white/5">
                            <span className="text-[10px] font-mono text-zinc-500 uppercase block">Telefone / WhatsApp</span>
                            <strong className="text-white font-mono text-sm">{profilePhone || "Não informado"}</strong>
                          </div>
                          <div className="bg-stone-950 p-3 rounded border border-white/5">
                            <span className="text-[10px] font-mono text-zinc-500 uppercase block">Tipo de Conta</span>
                            <strong className="text-emerald-400 font-mono uppercase text-sm">{role}</strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CLIENT: CHAT */}
                    {activeTab === "chat" && (
                      <div className="bg-stone-900 border border-white/10 rounded p-4 flex flex-col h-[450px]">
                        <h5 className="font-display font-bold text-xs uppercase tracking-wider text-white mb-3">Atendimento e Suporte Direto</h5>
                        <div className="flex-1 overflow-y-auto space-y-2 p-2 bg-stone-950 rounded border border-white/5">
                          {chatMessages.length === 0 ? (
                            <p className="text-center py-8 text-zinc-600 text-xs font-mono">Nenhuma mensagem ainda. Envie uma dúvida para a equipe!</p>
                          ) : (
                            chatMessages.map((m) => (
                              <div key={m.id} className={cn("max-w-[80%] p-3 rounded text-xs leading-relaxed", m.senderId === user.uid ? "bg-brand-red text-white ml-auto" : "bg-stone-800 text-zinc-200")}>
                                <p>{m.text}</p>
                                <span className="text-[8px] opacity-60 font-mono block text-right mt-1">{new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                              </div>
                            ))
                          )}
                          <div ref={chatEndRef} />
                        </div>
                        <form onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newMsg.trim()) return;
                          const cleanText = sanitizeText(newMsg, 2000);
                          const cleanSenderName = sanitizeText(profileName, 100) || "Cliente";
                          if (!cleanText) return;
                          await addDoc(collection(db, "messages"), cleanFirestoreData({
                            id: "msg-" + Date.now(),
                            senderId: user.uid,
                            senderName: cleanSenderName,
                            recipientId: "admin",
                            text: cleanText,
                            createdAt: new Date().toISOString()
                          }));
                          // Trigger instant iPhone Push Notification to Admin
                          auth.currentUser
                            ?.getIdToken()
                            .then((idToken) =>
                              fetch("/api/push/notify-chat", {
                                method: "POST",
                                headers: {
                                  "Content-Type": "application/json",
                                  Authorization: `Bearer ${idToken}`,
                                },
                                body: JSON.stringify({
                                  senderName: cleanSenderName,
                                  text: cleanText,
                                }),
                              })
                            )
                            .catch(() => {});
                          setNewMsg("");
                        }} className="flex gap-2 mt-3">
                          <input type="text" value={newMsg} onChange={(e) => setNewMsg(e.target.value)} placeholder="Digite sua mensagem para a gerência..." className="flex-1 bg-stone-950 border border-white/10 px-3 py-2 rounded text-xs text-white focus:outline-none" />
                          <button type="submit" className="bg-brand-red text-white font-mono text-xs px-4 rounded font-bold">Enviar</button>
                        </form>
                      </div>
                    )}

                    {/* ADMIN: SEO, GOOGLE & META ADS (UNIFIED MODULE) */}
                    {(activeTab === "admin-seo-marketing" || activeTab === "admin-seo" || activeTab === "admin-marketing") && (
                      <div className="space-y-6">
                        {/* SUB-TABS SWITCHER */}
                        <div className="flex flex-wrap items-center gap-2 p-1.5 bg-stone-900 border border-white/10 rounded-lg w-fit">
                          <button
                            type="button"
                            onClick={() => setSeoMarketingSubTab("seo")}
                            className={cn(
                              "px-4 py-2 rounded-md font-mono text-xs font-bold flex items-center gap-2 transition-all cursor-pointer",
                              seoMarketingSubTab === "seo"
                                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                                : "text-zinc-400 hover:text-white hover:bg-white/5 border border-transparent"
                            )}
                          >
                            <Search size={14} className="text-amber-400" />
                            <span>Otimização SEO & Buscas por IA (Google)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSeoMarketingSubTab("ads")}
                            className={cn(
                              "px-4 py-2 rounded-md font-mono text-xs font-bold flex items-center gap-2 transition-all cursor-pointer",
                              seoMarketingSubTab === "ads"
                                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm"
                                : "text-zinc-400 hover:text-white hover:bg-white/5 border border-transparent"
                            )}
                          >
                            <Globe size={14} className="text-cyan-400" />
                            <span>Google & Meta Ads (Tags & Pixel)</span>
                          </button>
                        </div>

                        {seoMarketingSubTab === "seo" ? (
                          <AdminSeoSettings
                            initialSettings={seoSettings}
                            onSave={handleSaveSeoSettings}
                            isSaving={isSavingSeo}
                          />
                        ) : (
                          <div className="space-y-6">
                            <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                              <div>
                                <div className="flex items-center gap-2">
                                  <Globe className="text-cyan-400" size={18} />
                                  <h5 className="font-display font-bold text-xs uppercase tracking-widest text-cyan-400">
                                    Central de Integrações Google & Meta (Gerenciador de Anúncios)
                                  </h5>
                                </div>
                                <p className="text-zinc-400 text-xs font-sans mt-1">
                                  Configure as tags do Google Analytics 4, Google Ads Conversions, Meta Pixel (Facebook/Instagram Ads) e Google Meu Negócio para rastrear leads e otimizar campanhas de tráfego pago.
                                </p>
                              </div>

                              {marketingSaveSuccess && (
                                <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 p-3 rounded text-xs flex items-center gap-2">
                                  <CheckCircle2 size={16} /> {marketingSaveSuccess}
                                </div>
                              )}

                              <form onSubmit={handleSaveMarketingSettings} className="space-y-6 text-xs">
                            {/* STATUS SUMMARY BADGES */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-[10px]">
                              <div className={cn("p-3 rounded border flex flex-col justify-between gap-1", marketingSettings.enableGA4 && marketingSettings.ga4MeasurementId?.startsWith("G-") ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-300" : "bg-stone-950 border-white/10 text-zinc-500")}>
                                <span className="uppercase text-[9px]">Google Analytics 4</span>
                                <strong className="text-xs">{marketingSettings.enableGA4 && marketingSettings.ga4MeasurementId?.startsWith("G-") ? "🟢 Conectado" : "⚪ Aguardando ID"}</strong>
                              </div>
                              <div className={cn("p-3 rounded border flex flex-col justify-between gap-1", marketingSettings.enableGoogleAds && marketingSettings.googleAdsId?.startsWith("AW-") ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-300" : "bg-stone-950 border-white/10 text-zinc-500")}>
                                <span className="uppercase text-[9px]">Google Ads</span>
                                <strong className="text-xs">{marketingSettings.enableGoogleAds && marketingSettings.googleAdsId?.startsWith("AW-") ? "🟢 Conectado" : "⚪ Aguardando ID"}</strong>
                              </div>
                              <div className={cn("p-3 rounded border flex flex-col justify-between gap-1", marketingSettings.enableMetaPixel && marketingSettings.metaPixelId && marketingSettings.metaPixelId.length > 5 ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-300" : "bg-stone-950 border-white/10 text-zinc-500")}>
                                <span className="uppercase text-[9px]">Meta Pixel (FB)</span>
                                <strong className="text-xs">{marketingSettings.enableMetaPixel && marketingSettings.metaPixelId && marketingSettings.metaPixelId.length > 5 ? "🟢 Conectado" : "⚪ Aguardando ID"}</strong>
                              </div>
                              <div className={cn("p-3 rounded border flex flex-col justify-between gap-1", marketingSettings.enableGoogleBusiness ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-300" : "bg-stone-950 border-white/10 text-zinc-500")}>
                                <span className="uppercase text-[9px]">Google Meu Negócio</span>
                                <strong className="text-xs">{marketingSettings.enableGoogleBusiness ? "🟢 Ativo no Site" : "⚪ Desativado"}</strong>
                              </div>
                            </div>

                            {/* 1. GOOGLE ANALYTICS 4 */}
                            <div className="p-4 bg-stone-950/80 border border-white/10 rounded space-y-4">
                              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                                <label className="font-bold text-white uppercase font-mono flex items-center gap-2">
                                  <BarChart2 size={14} className="text-emerald-400" /> Google Analytics 4 (GA4)
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer font-mono text-[10px] text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={marketingSettings.enableGA4 ?? true}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, enableGA4: e.target.checked })}
                                    className="rounded border-white/20 bg-stone-900 text-brand-red focus:ring-0"
                                  />
                                  <span>Ativar GA4 Tag</span>
                                </label>
                              </div>
                              <div>
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                  ID de Medição do GA4 (Measurement ID)
                                </label>
                                <input
                                  type="text"
                                  placeholder="Ex: G-ABC123XYZ0"
                                  value={marketingSettings.ga4MeasurementId || ""}
                                  onChange={(e) => setMarketingSettings({ ...marketingSettings, ga4MeasurementId: e.target.value })}
                                  className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                                />
                                <span className="text-[10px] text-zinc-500 font-mono mt-1 block">
                                  Obtenha no painel do Google Analytics &gt; Admin &gt; Fluxos de Dados (Data Streams).
                                </span>
                              </div>
                            </div>

                            {/* 2. GOOGLE ADS CONVERSION TRACKING */}
                            <div className="p-4 bg-stone-950/80 border border-white/10 rounded space-y-4">
                              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                                <label className="font-bold text-white uppercase font-mono flex items-center gap-2">
                                  <Zap size={14} className="text-amber-400" /> Google Ads (Conversões de Anúncios)
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer font-mono text-[10px] text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={marketingSettings.enableGoogleAds ?? true}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, enableGoogleAds: e.target.checked })}
                                    className="rounded border-white/20 bg-stone-900 text-brand-red focus:ring-0"
                                  />
                                  <span>Ativar Google Ads</span>
                                </label>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                    ID da Conta do Google Ads (AW-ID)
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Ex: AW-123456789"
                                    value={marketingSettings.googleAdsId || ""}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, googleAdsId: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                    Rótulo / Label da Ação de Conversão
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Ex: AW-123456789/aBcD_eFgHiJ"
                                    value={marketingSettings.googleAdsConversionLabel || ""}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, googleAdsConversionLabel: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                                  />
                                </div>
                              </div>
                              <span className="text-[10px] text-zinc-500 font-mono block">
                                Dispara automaticamente eventos de conversão no Google Ads quando um cliente agenda uma locação ou entra em contato pelo WhatsApp.
                              </span>
                            </div>

                            {/* 3. GERENCIADOR DE ANÚNCIOS (META / FACEBOOK ADS PIXEL) */}
                            <div className="p-4 bg-stone-950/80 border border-white/10 rounded space-y-4">
                              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                                <label className="font-bold text-white uppercase font-mono flex items-center gap-2">
                                  <Users size={14} className="text-blue-400" /> Gerenciador de Anúncios Meta (Facebook & Instagram Pixel)
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer font-mono text-[10px] text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={marketingSettings.enableMetaPixel ?? true}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, enableMetaPixel: e.target.checked })}
                                    className="rounded border-white/20 bg-stone-900 text-brand-red focus:ring-0"
                                  />
                                  <span>Ativar Meta Pixel</span>
                                </label>
                              </div>
                              <div>
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                  ID do Meta Pixel (Gerenciador de Eventos)
                                </label>
                                <input
                                  type="text"
                                  placeholder="Ex: 123456789012345"
                                  value={marketingSettings.metaPixelId || ""}
                                  onChange={(e) => setMarketingSettings({ ...marketingSettings, metaPixelId: e.target.value })}
                                  className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                                />
                                <span className="text-[10px] text-zinc-500 font-mono mt-1 block">
                                  O Meta Pixel monitora visualizações de página, conversões de leads do WhatsApp e inícios de agendamento no Facebook e Instagram.
                                </span>
                              </div>
                            </div>

                            {/* 4. GOOGLE MEU NEGÓCIO */}
                            <div className="p-4 bg-stone-950/80 border border-white/10 rounded space-y-4">
                              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                                <label className="font-bold text-white uppercase font-mono flex items-center gap-2">
                                  <Star size={14} className="text-amber-400" /> Google Meu Negócio (Perfil da Sede e Avaliações 5 Estrelas)
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer font-mono text-[10px] text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={marketingSettings.enableGoogleBusiness ?? true}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, enableGoogleBusiness: e.target.checked })}
                                    className="rounded border-white/20 bg-stone-900 text-brand-red focus:ring-0"
                                  />
                                  <span>Exibir Selo de Avaliações</span>
                                </label>
                              </div>

                              <div className="space-y-3">
                                <div>
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                    Link Direto do Perfil no Google Maps
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Ex: https://maps.google.com/?q=Largo+do+Paissandu+72+Sao+Paulo"
                                    value={marketingSettings.googleBusinessProfileUrl || ""}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, googleBusinessProfileUrl: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red text-xs"
                                  />
                                </div>

                                <div>
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                    Link Direto para Coletar Avaliação de 5 Estrelas
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Ex: https://www.google.com/maps/search/?api=1&query=Tri%C3%A2ngulo+Est%C3%BAdio+Fotoclub+Largo+do+Paissandu+72+Sao+Paulo"
                                    value={marketingSettings.googleBusinessReviewUrl || ""}
                                    onChange={(e) => setMarketingSettings({ ...marketingSettings, googleBusinessReviewUrl: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red text-xs"
                                  />
                                  <p className="text-[10px] text-zinc-500 font-sans mt-1">
                                    Insira a URL do seu perfil no Google Maps, link de avaliação direta do Google (g.page) ou busca da sua empresa no Google.
                                  </p>
                                </div>
                              </div>
                            </div>

                            {/* SUBMIT BUTTON */}
                            <div className="flex items-center justify-between pt-2">
                              <button
                                type="button"
                                onClick={() => {
                                  trackConversionEvent("admin_test_conversion", { test: true });
                                  alert("Evento de teste de conversão disparado com sucesso no navegador! Verifique no Console F12 / Tag Assistant / Meta Pixel Helper.");
                                }}
                                className="bg-stone-800 hover:bg-stone-700 text-cyan-300 font-mono text-xs uppercase px-4 py-3 rounded font-bold transition-all cursor-pointer border border-cyan-500/30"
                              >
                                🧪 Testar Disparo de Evento
                              </button>

                              <button
                                type="submit"
                                className="bg-cyan-600 hover:bg-cyan-500 text-stone-950 font-mono text-xs uppercase px-6 py-3 rounded font-bold transition-all cursor-pointer shadow-lg"
                              >
                                Salvar Integrações
                              </button>
                            </div>
                          </form>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                    {/* ADMIN: CUPONS & PROMOÇÕES */}
                    {activeTab === "admin-coupons" && (
                      <div className="space-y-6 max-w-3xl">
                        <div className="border-b border-white/10 pb-4">
                          <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                            <Sparkles size={18} className="text-brand-red" />
                            Cupons de Desconto & Promoções
                          </h5>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            Crie códigos promocionais para campanhas no Instagram, Google Ads ou fidelidade de fotógrafos recorrentes.
                          </p>
                        </div>

                        {couponSaveMsg && (
                          <div className="bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 p-3 rounded-lg text-xs">
                            {couponSaveMsg}
                          </div>
                        )}

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const code = newCouponCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
                            if (!code || newCouponValue <= 0) return;
                            const next: CouponItem[] = [
                              {
                                code,
                                type: newCouponType,
                                value: Number(newCouponValue),
                                label: newCouponLabel.trim() || (newCouponType === "percent" ? `${newCouponValue}% OFF` : `R$ ${newCouponValue},00 OFF`),
                                active: true,
                              },
                              ...couponsList.filter((c) => c.code !== code),
                            ];
                            setNewCouponCode("");
                            setNewCouponLabel("");
                            persistCoupons(next, `✅ Cupom ${code} salvo e ativo!`);
                          }}
                          className="bg-stone-900 border border-white/10 rounded-xl p-5 space-y-4"
                        >
                          <h6 className="text-xs font-mono uppercase text-zinc-300 font-bold">Novo Cupom Promocional</h6>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <input
                              type="text"
                              required
                              value={newCouponCode}
                              onChange={(e) => setNewCouponCode(e.target.value.toUpperCase())}
                              placeholder="Código (ex: VIP20)"
                              className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white uppercase"
                            />
                            <select
                              value={newCouponType}
                              onChange={(e) => setNewCouponType(e.target.value as "percent" | "fixed")}
                              className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
                            >
                              <option value="percent">Percentual (%)</option>
                              <option value="fixed">Valor Fixo (R$)</option>
                            </select>
                            <input
                              type="number"
                              required
                              min={1}
                              value={newCouponValue}
                              onChange={(e) => setNewCouponValue(Number(e.target.value))}
                              placeholder="Valor"
                              className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                            />
                            <input
                              type="text"
                              value={newCouponLabel}
                              onChange={(e) => setNewCouponLabel(e.target.value)}
                              placeholder="Descrição curta"
                              className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
                            />
                          </div>
                          <button
                            type="submit"
                            className="bg-brand-red hover:bg-red-600 text-white text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Plus size={14} />
                            <span>Adicionar Cupom</span>
                          </button>
                        </form>

                        <div className="space-y-2.5">
                          {couponsList.map((c) => (
                            <div key={c.code} className="bg-stone-900 border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold text-white bg-white/5 px-2.5 py-0.5 rounded">{c.code}</span>
                                  <span className={cn("text-[10px] font-mono px-2 py-0.5 rounded", c.active ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-400")}>
                                    {c.active ? "ATIVO" : "PAUSADO"}
                                  </span>
                                </div>
                                <p className="text-xs text-zinc-400 mt-1">
                                  {c.label} • Desconto: {c.type === "percent" ? `${c.value}%` : `R$ ${c.value},00`}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = couponsList.map((item) => item.code === c.code ? { ...item, active: !item.active } : item);
                                    persistCoupons(next, `Cupom ${c.code} atualizado.`);
                                  }}
                                  className="bg-stone-800 hover:bg-stone-700 text-zinc-200 text-xs px-3 py-1.5 rounded-lg cursor-pointer"
                                >
                                  {c.active ? "Pausar" : "Ativar"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = couponsList.filter((item) => item.code !== c.code);
                                    persistCoupons(next, `Cupom ${c.code} removido.`);
                                  }}
                                  className="bg-red-600 hover:bg-red-500 text-white text-xs px-3 py-1.5 rounded-lg cursor-pointer inline-flex items-center gap-1"
                                >
                                  <Trash2 size={12} />
                                  <span>Excluir</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* ADMIN: INDIQUE E GANHE (GERENCIAMENTO DE INDICAÇÕES) */}
                        <div className="pt-4 border-t border-white/10 space-y-3">
                          <h6 className="font-display font-bold text-sm text-white flex items-center gap-2">
                            <Users size={16} className="text-amber-400" />
                            Indique e Ganhe — Indicações Cadastradas ({allReferrals.length})
                          </h6>
                          {allReferrals.length === 0 ? (
                            <p className="text-xs text-zinc-500">Nenhuma indicação registrada ainda.</p>
                          ) : (
                            <div className="space-y-2.5">
                              {allReferrals.map((ref) => (
                                <div key={ref.id} className="bg-stone-900 border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="text-xs space-y-0.5">
                                    <p className="text-white font-semibold">
                                      {ref.referrerName} <span className="text-zinc-400 font-normal">({ref.referrerEmail})</span>
                                    </p>
                                    <p className="text-zinc-400">
                                      Indicou: <strong className="text-emerald-300">{ref.friendEmail}</strong> {ref.friendName ? `(${ref.friendName})` : ""}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {ref.status === "rewarded" ? (
                                      <span className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[10px] px-2.5 py-1 rounded font-bold">
                                        ✅ Cupom: {ref.rewardCouponCode}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleAdminIssueRewardCoupon({
                                          userId: ref.referrerUid,
                                          userEmail: ref.referrerEmail,
                                          userName: ref.referrerName,
                                          source: "referral",
                                          referralId: ref.id,
                                          friendEmail: ref.friendEmail,
                                        })}
                                        className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
                                      >
                                        Liberar Cupom 1h Grátis
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* ADMIN: FIDELIDADE 10H (HORAS ACUMULADAS POR CLIENTE) */}
                        <div className="pt-4 border-t border-white/10 space-y-3">
                          <h6 className="font-display font-bold text-sm text-white flex items-center gap-2">
                            <Award size={16} className="text-emerald-400" />
                            Fidelidade 10h — Progresso dos Clientes
                          </h6>
                          {(() => {
                            const byClient: Record<string, { userId: string; email: string; name: string; bookings: Booking[] }> = {};
                            allBookings.forEach((b) => {
                              const key = (b.clientEmail || b.userId || "").toLowerCase();
                              if (!key) return;
                              if (!byClient[key]) {
                                byClient[key] = { userId: b.userId || key, email: b.clientEmail || "", name: b.clientName || key, bookings: [] };
                              }
                              byClient[key].bookings.push(b);
                            });
                            const clientRows = Object.values(byClient)
                              .map((c) => {
                                const prog = computeLoyaltyProgress(c.bookings);
                                const issuedFromRewards = allRewardCoupons.filter(
                                  (rc) => rc.source === "loyalty_10h" && (rc.userId === c.userId || rc.userEmail.toLowerCase() === c.email.toLowerCase())
                                ).length;
                                const issuedFromGlobal = couponsList.filter(
                                  (gc) => gc.source === "loyalty_10h" && (gc.userId === c.userId || (gc.userEmail || "").toLowerCase() === c.email.toLowerCase())
                                ).length;
                                const issuedCount = Math.max(issuedFromRewards, issuedFromGlobal);
                                return { ...c, ...prog, issuedCount };
                              })
                              .sort((a, b) => b.totalHours - a.totalHours);

                            if (clientRows.length === 0) {
                              return <p className="text-xs text-zinc-500">Nenhuma locação contabilizada ainda.</p>;
                            }

                            return (
                              <div className="space-y-2.5">
                                {clientRows.map((c) => {
                                  const pendingRewards = Math.max(0, c.earnedCycles - c.issuedCount);
                                  return (
                                    <div key={c.email || c.userId} className="bg-stone-900 border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                      <div className="flex-1 min-w-0 space-y-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <p className="text-xs text-white font-semibold truncate">
                                            {c.name} <span className="text-zinc-400 font-normal">({c.email})</span>
                                          </p>
                                          <span className="font-mono text-xs text-amber-300 font-bold shrink-0">
                                            {c.totalHours}h totais ({c.currentCycleHours}/10h)
                                          </span>
                                        </div>
                                        <div className="w-full h-2 bg-stone-950 rounded-full overflow-hidden border border-white/5">
                                          <div
                                            className="h-full bg-gradient-to-r from-brand-red to-emerald-400"
                                            style={{ width: `${c.progressPercent}%` }}
                                          />
                                        </div>
                                        <p className="text-[10px] font-mono text-zinc-400">
                                          Cupons 10h liberados: {c.issuedCount} {pendingRewards > 0 ? `• 🎁 ${pendingRewards} pendente(s) de liberação!` : ""}
                                        </p>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => handleAdminIssueRewardCoupon({
                                          userId: c.userId,
                                          userEmail: c.email,
                                          userName: c.name,
                                          source: "loyalty_10h",
                                          milestoneHours: Math.max(10, (c.issuedCount + 1) * 10),
                                        })}
                                        className={cn(
                                          "text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer shrink-0 transition-colors",
                                          pendingRewards > 0
                                            ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
                                            : "bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10"
                                        )}
                                      >
                                        {pendingRewards > 0 ? "🎁 Liberar 1h Grátis" : "Emitir Cupom 1h"}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    )}

                    {/* ADMIN: MÉTRICAS & RELATÓRIOS */}
                    {activeTab === "admin-analytics" && (
                      <div className="space-y-4">
                        <AdminAnalyticsDashboard bookings={allBookings} />
                      </div>
                    )}

                    {/* ADMIN: GERENCIAMENTO DE LOCAÇÕES (DA ÚLTIMA FEITA ATÉ A MAIS ANTIGA) */}
                    {activeTab === "admin-bookings" && (() => {
                      const q = bookingSearchQuery.trim().toLowerCase();
                      const visibleBookings = [...allBookings]
                        .filter((b) => {
                          if (bookingStatusFilter !== "Todas" && b.status !== bookingStatusFilter) return false;
                          if (!q) return true;
                          return (
                            (b.clientName || "").toLowerCase().includes(q) ||
                            (b.clientEmail || "").toLowerCase().includes(q) ||
                            (b.id || "").toLowerCase().includes(q) ||
                            (b.date || "").toLowerCase().includes(q)
                          );
                        })
                        .sort((a, b) => {
                          if (bookingSortMode === "latest_created") {
                            return parseCreatedTime(b.createdAt, b.date, b.timeSlot) - parseCreatedTime(a.createdAt, a.date, a.timeSlot);
                          }
                          const diff = parseBookingScheduleTime(a.date, a.timeSlot) - parseBookingScheduleTime(b.date, b.timeSlot);
                          return bookingSortMode === "schedule_asc" ? diff : -diff;
                        });

                      const reservedCount = allBookings.filter((b) => b.status === "Reservada").length;
                      const pendingCount = allBookings.filter((b) => b.status === "Pendente" || b.status === "Simulada").length;
                      const paidCount = allBookings.filter((b) => b.depositPaid).length;

                      return (
                        <div className="space-y-5">
                          {/* Clean Header */}
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
                            <div>
                              <h5 className="font-display font-bold text-base text-white flex items-center gap-2">
                                <Calendar size={18} className="text-brand-red" />
                                Gerenciamento de Locações
                              </h5>
                              <p className="text-xs text-zinc-400 mt-0.5">
                                {bookingSortMode === "latest_created"
                                  ? "Exibindo da última reserva feita até a mais antiga"
                                  : bookingSortMode === "schedule_desc"
                                  ? "Ordenado por data de agendamento (mais recente → mais antiga)"
                                  : "Ordenado por data de agendamento (próximas primeiro)"}{" "}
                                • {visibleBookings.length} de {allBookings.length}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                              <button
                                type="button"
                                onClick={() => handleExportBookingsCsv(visibleBookings)}
                                className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold px-3 py-2 rounded-lg cursor-pointer transition-colors"
                                title="Exportar lista filtrada para Excel/CSV"
                              >
                                <Download size={13} />
                                <span>Exportar CSV</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowBlockForm((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 bg-stone-800 hover:bg-stone-700 text-amber-300 border border-amber-500/30 text-[11px] font-semibold px-3 py-2 rounded-lg cursor-pointer transition-colors"
                              >
                                <Lock size={13} />
                                <span>Bloquear Horário ({manualBlocks.length})</span>
                              </button>
                              <div className="flex items-center gap-1 bg-stone-900 border border-white/10 p-1 rounded-lg">
                                <button
                                  type="button"
                                  onClick={() => setBookingSortMode("latest_created")}
                                  className={cn(
                                    "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                                    bookingSortMode === "latest_created" ? "bg-brand-red text-white" : "text-zinc-400 hover:text-white"
                                  )}
                                >
                                  Última → Antiga
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBookingSortMode("schedule_desc")}
                                  className={cn(
                                    "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                                    bookingSortMode === "schedule_desc" ? "bg-brand-red text-white" : "text-zinc-400 hover:text-white"
                                  )}
                                >
                                  Data ↓
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBookingSortMode("schedule_asc")}
                                  className={cn(
                                    "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                                    bookingSortMode === "schedule_asc" ? "bg-brand-red text-white" : "text-zinc-400 hover:text-white"
                                  )}
                                >
                                  Data ↑
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Collapsible Manual Slot Blocker */}
                          {showBlockForm && (
                            <div className="bg-stone-900 border border-amber-500/30 rounded-xl p-4 space-y-3">
                              <div className="flex items-center justify-between">
                                <h6 className="text-xs font-mono uppercase text-amber-300 font-bold flex items-center gap-1.5">
                                  <Lock size={13} />
                                  Bloqueio Manual de Agenda (Manutenção / Evento Interno)
                                </h6>
                                <button
                                  type="button"
                                  onClick={() => setShowBlockForm(false)}
                                  className="text-zinc-400 hover:text-white text-xs cursor-pointer"
                                >
                                  Fechar ✕
                                </button>
                              </div>
                              {blockMsg && <p className="text-xs text-emerald-400">{blockMsg}</p>}
                              <form onSubmit={handleCreateManualBlock} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                                <input
                                  type="date"
                                  required
                                  value={blockDate}
                                  onChange={(e) => setBlockDate(e.target.value)}
                                  className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                                />
                                <input
                                  type="time"
                                  required
                                  value={blockStart}
                                  onChange={(e) => setBlockStart(e.target.value)}
                                  className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                                />
                                <input
                                  type="time"
                                  required
                                  value={blockEnd}
                                  onChange={(e) => setBlockEnd(e.target.value)}
                                  className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                                />
                                <button
                                  type="submit"
                                  className="bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer"
                                >
                                  Bloquear Faixa
                                </button>
                              </form>
                              {manualBlocks.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
                                  {manualBlocks.map((mb) => (
                                    <span key={mb.id} className="inline-flex items-center gap-2 bg-stone-950 border border-amber-500/30 text-amber-200 text-[11px] font-mono px-2.5 py-1 rounded-md">
                                      <span>{formatBookingDateBr(mb.date)} • {mb.timeSlot}</span>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveManualBlock(mb.id)}
                                        className="text-red-400 hover:text-red-300 cursor-pointer font-bold"
                                        title="Remover bloqueio"
                                      >
                                        ✕
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Quick Operational Summary Strip */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="bg-stone-900/80 border border-white/10 rounded-xl p-3">
                              <span className="text-[10px] font-mono uppercase text-zinc-500 block">Total</span>
                              <span className="text-lg font-mono font-bold tabular-nums text-white">{allBookings.length}</span>
                            </div>
                            <div className="bg-stone-900/80 border border-emerald-500/20 rounded-xl p-3">
                              <span className="text-[10px] font-mono uppercase text-emerald-400 block">Reservadas</span>
                              <span className="text-lg font-mono font-bold tabular-nums text-emerald-300">{reservedCount}</span>
                            </div>
                            <div className="bg-stone-900/80 border border-amber-500/20 rounded-xl p-3">
                              <span className="text-[10px] font-mono uppercase text-amber-400 block">Pendentes</span>
                              <span className="text-lg font-mono font-bold tabular-nums text-amber-300">{pendingCount}</span>
                            </div>
                            <div className="bg-stone-900/80 border border-sky-500/20 rounded-xl p-3">
                              <span className="text-[10px] font-mono uppercase text-sky-400 block">Sinais Pagos</span>
                              <span className="text-lg font-mono font-bold tabular-nums text-sky-300">{paidCount}</span>
                            </div>
                          </div>

                          {/* Search + Status Filter Bar */}
                          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                            <div className="relative flex-1 max-w-md">
                              <Search size={14} strokeWidth={1.75} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                              <input
                                type="text"
                                value={bookingSearchQuery}
                                onChange={(e) => setBookingSearchQuery(e.target.value)}
                                placeholder="Buscar por cliente, e-mail, data ou #código..."
                                className="w-full bg-stone-900 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-red"
                              />
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap">
                              {["Todas", "Reservada", "Pendente", "Simulada", "Concluída", "Cancelada"].map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => setBookingStatusFilter(st)}
                                  className={cn(
                                    "px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-all cursor-pointer",
                                    bookingStatusFilter === st
                                      ? "bg-brand-red text-white shadow-sm"
                                      : "bg-stone-900 text-zinc-400 hover:text-white border border-white/5"
                                  )}
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Bulk Selection & Action Toolbar (Refine Admin Pattern) */}
                          {visibleBookings.length > 0 && (() => {
                            const visibleIds = visibleBookings.map((vb) => vb.id);
                            const allVisibleSelected =
                              visibleIds.length > 0 && visibleIds.every((id) => selectedBookingIds.includes(id));
                            return (
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-stone-900/70 border border-white/10 rounded-xl px-3.5 py-2.5">
                                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={allVisibleSelected}
                                    onChange={() => {
                                      if (allVisibleSelected) {
                                        setSelectedBookingIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
                                      } else {
                                        setSelectedBookingIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                                      }
                                    }}
                                    className="rounded border-white/20 bg-stone-950 accent-brand-red w-3.5 h-3.5 cursor-pointer"
                                  />
                                  <span className="font-mono text-[11px] tabular-nums">
                                    Selecionar visíveis ({visibleBookings.length})
                                  </span>
                                </label>

                                {selectedBookingIds.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[11px] font-mono font-semibold text-white tabular-nums bg-white/10 px-2.5 py-1 rounded-md">
                                      {selectedBookingIds.length} selecionada(s)
                                    </span>
                                    <button
                                      type="button"
                                      disabled={bulkProcessing}
                                      onClick={() => handleBulkCancelBookings(selectedBookingIds)}
                                      className="bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-medium px-2.5 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <AlertTriangle size={12} strokeWidth={1.75} aria-hidden="true" />
                                      <span>Cancelar ({selectedBookingIds.length})</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={bulkProcessing}
                                      onClick={() => handleBulkDeleteBookings(selectedBookingIds)}
                                      className="bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold px-3 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />
                                      <span>Excluir ({selectedBookingIds.length})</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setSelectedBookingIds([])}
                                      className="text-[11px] font-mono text-zinc-400 hover:text-white px-2 py-1 cursor-pointer"
                                    >
                                      Limpar
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* Bookings List */}
                          {visibleBookings.length === 0 ? (
                            <div className="text-center py-12 bg-stone-900/60 border border-white/5 rounded-xl">
                              <Calendar size={28} className="mx-auto text-zinc-600 mb-2" />
                              <p className="text-zinc-400 text-xs">Nenhum agendamento encontrado para este filtro.</p>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {visibleBookings.map((b) => {
                                const dayBadge = getBookingDayBadge(b.date);
                                const isSelected = selectedBookingIds.includes(b.id);
                                const isRescheduling = reschedulingId === b.id;
                                return (
                                  <div
                                    key={b.id}
                                    className={cn(
                                      "bg-stone-900/90 border p-4 rounded-xl transition-colors space-y-3",
                                      isSelected
                                        ? "border-brand-red/60 bg-brand-red/[0.04] ring-1 ring-brand-red/20"
                                        : "border-white/10 hover:border-white/20"
                                    )}
                                  >
                                    <div className="flex flex-col md:flex-row justify-between items-start gap-4">
                                      {/* Left: Selection Checkbox + Prominent Date & Client Info */}
                                      <div className="flex items-start gap-3 min-w-0">
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          onChange={() => toggleSelectBooking(b.id)}
                                          aria-label={`Selecionar reserva #${b.id} de ${b.clientName}`}
                                          className="mt-2.5 rounded border-white/20 bg-stone-950 accent-brand-red w-4 h-4 shrink-0 cursor-pointer"
                                        />
                                        <div className="bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-center shrink-0 min-w-[96px]">
                                          <span className="text-[10px] font-mono uppercase text-zinc-500 block">Data</span>
                                          <span className="text-xs font-mono font-bold tabular-nums text-white block mt-0.5">
                                            {formatBookingDateBr(b.date)}
                                          </span>
                                          <span className="text-[10px] font-mono tabular-nums text-brand-red block mt-0.5">
                                            {b.timeSlot || "-"}
                                          </span>
                                        </div>

                                        <div className="min-w-0">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <span className="font-mono text-[10px] tabular-nums bg-white/5 text-zinc-300 px-2 py-0.5 rounded font-semibold">
                                              #{b.id}
                                            </span>
                                            {dayBadge && (
                                              <span className={cn("font-mono text-[9px] px-2 py-0.5 rounded border font-bold uppercase", dayBadge.className)}>
                                                {dayBadge.label}
                                              </span>
                                            )}
                                            <span
                                              className={cn(
                                                "font-mono text-[10px] px-2 py-0.5 rounded font-semibold",
                                                b.depositPaid
                                                  ? "bg-emerald-500/15 text-emerald-300"
                                                  : "bg-amber-500/15 text-amber-300"
                                              )}
                                            >
                                              {b.depositPaid ? "Sinal Pago" : "Sinal Pendente"}
                                            </span>
                                          </div>
                                          <h6 className="font-semibold text-sm text-white mt-1.5 truncate">
                                            {b.clientName}
                                          </h6>
                                          <p className="text-zinc-400 text-xs truncate">
                                            {b.clientEmail} {b.clientPhone ? `• ${b.clientPhone}` : ""}
                                          </p>
                                          <p className="text-zinc-500 text-[11px] font-mono tabular-nums mt-0.5">
                                            {b.spaceName} • {b.durationHours}h
                                          </p>
                                        </div>
                                      </div>

                                      {/* Right: Price + High-Visibility Actions */}
                                      <div className="flex flex-row md:flex-col items-center md:items-end justify-between w-full md:w-auto gap-2 shrink-0">
                                        <div className="text-left md:text-right">
                                          <span className="text-[10px] font-mono text-zinc-500 uppercase block">Total</span>
                                          <span className="font-mono text-base font-bold tabular-nums text-white">
                                            R$ {(b.totalPrice || 0).toFixed(2).replace(".", ",")}
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-2 flex-wrap justify-end">
                                          <button
                                            type="button"
                                            onClick={() => { setContractBooking(b); setIsContractOpen(true); }}
                                            className="bg-stone-800 hover:bg-stone-700 text-zinc-200 border border-white/10 text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors"
                                            title="Baixar Contrato Oficial em PDF"
                                          >
                                            <Download size={13} strokeWidth={1.75} aria-hidden="true" className="text-emerald-400 shrink-0" />
                                            <span>Contrato</span>
                                          </button>

                                          <a
                                            href={buildGoogleCalendarUrl(b)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors"
                                            title="Adicionar esta locação ao Google Agenda"
                                          >
                                            <Calendar size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                            <span>Agenda</span>
                                          </a>

                                          <a
                                            href={buildBookingWhatsAppUrl(b)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors"
                                            title="Abrir WhatsApp com confirmação, endereço e saldo pronto"
                                          >
                                            <MessageSquare size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                            <span>WhatsApp</span>
                                          </a>

                                          <button
                                            type="button"
                                            onClick={() => handleOpenInspection(b)}
                                            className={cn(
                                              "text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors border",
                                              bookingInspections[b.id]?.checkInDone && bookingInspections[b.id]?.checkOutDone
                                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                                : inspectingBookingId === b.id
                                                ? "bg-white/15 text-white border-white/30"
                                                : "bg-stone-800 hover:bg-stone-700 text-zinc-200 border-white/10"
                                            )}
                                            title="Checklist digital de vistoria (entrada/saída)"
                                          >
                                            <CheckCircle2 size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                            <span>Vistoria</span>
                                          </button>

                                          {b.status === "Concluída" && (
                                            <button
                                              type="button"
                                              disabled={sendingPostSessionId === b.id}
                                              onClick={() => handleSendPostSessionEmail(b, false)}
                                              className="bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                                              title="Enviar e-mail pós-sessão com link de avaliação Google + progresso Fidelidade 10h"
                                            >
                                              <Star size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                              <span>{sendingPostSessionId === b.id ? "Enviando..." : "Pós-Sessão"}</span>
                                            </button>
                                          )}

                                          <button
                                            type="button"
                                            onClick={() => handleStartReschedule(b)}
                                            className={cn(
                                              "text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors border",
                                              isRescheduling
                                                ? "bg-white/15 text-white border-white/30"
                                                : "bg-stone-800 hover:bg-stone-700 text-zinc-200 border-white/10"
                                            )}
                                            title="Remarcar data e horário desta locação"
                                          >
                                            <Clock size={13} strokeWidth={1.75} aria-hidden="true" className="text-amber-400 shrink-0" />
                                            <span>Remarcar</span>
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleCancelBooking(b.id, b.clientName)}
                                            className="bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors"
                                            title="Alterar status para Cancelada"
                                          >
                                            <AlertTriangle size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                            <span>Cancelar</span>
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleDeleteBooking(b.id, b.clientName)}
                                            className="bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                                            title="Excluir permanentemente este agendamento"
                                          >
                                            <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                                            <span>Excluir</span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>

                                    {/* Inline Quick Reschedule Form */}
                                    {isRescheduling && (() => {
                                      const policy = evaluateReschedulePolicy(b.date, b.timeSlot, rescheduleDate);
                                      return (
                                        <div className="bg-stone-950/90 border border-amber-500/30 rounded-lg p-3 space-y-2.5">
                                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                                            <span className="text-zinc-400">
                                              Regra contratual: mínimo <strong className="text-white">48h</strong> antes · nova data em até <strong className="text-white">30 dias</strong>
                                            </span>
                                            {policy.violates48h && (
                                              <span className="px-2 py-0.5 rounded bg-red-500/15 border border-red-500/40 text-red-300 font-semibold">
                                                ⚠️ Menos de 48h (perda do sinal)
                                              </span>
                                            )}
                                            {policy.violates30d && (
                                              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold">
                                                ⚠️ Fora da janela de 30 dias
                                              </span>
                                            )}
                                          </div>
                                          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                                            <div className="flex-1">
                                              <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                                                Nova Data (até 30 dias)
                                              </label>
                                              <input
                                                type="date"
                                                value={rescheduleDate}
                                                onChange={(e) => setRescheduleDate(e.target.value)}
                                                className="w-full bg-stone-900 border border-white/15 rounded-md px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                                              />
                                            </div>
                                            <div className="flex-1">
                                              <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                                                Novo Horário / Turno
                                              </label>
                                              <input
                                                type="text"
                                                value={rescheduleSlot}
                                                onChange={(e) => setRescheduleSlot(e.target.value)}
                                                placeholder="Ex: 14:00 às 18:00"
                                                className="w-full bg-stone-900 border border-white/15 rounded-md px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                                              />
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                              <button
                                                type="button"
                                                disabled={rescheduleSaving}
                                                onClick={() => handleSaveReschedule(b)}
                                                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3.5 py-1.5 rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                              >
                                                <Check size={13} strokeWidth={1.75} aria-hidden="true" />
                                                <span>{rescheduleSaving ? "Salvando..." : "Salvar Data"}</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setReschedulingId(null)}
                                                className="bg-stone-800 hover:bg-stone-700 text-zinc-300 text-xs px-3 py-1.5 rounded-md cursor-pointer"
                                              >
                                                Fechar
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })()}

                                    {/* Inline Digital Inspection Checklist (Entrada/Saída) */}
                                    {inspectingBookingId === b.id && inspectionDraft && (
                                      <div className="bg-stone-950/90 border border-emerald-500/30 rounded-lg p-3.5 space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[11px] font-mono font-bold uppercase text-emerald-300">
                                            📋 Checklist de Vistoria — Reserva #{b.id}
                                          </span>
                                          <span className="text-[10px] font-mono text-zinc-500">
                                            Cláusula 7ª · Registro salvo no painel
                                          </span>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs text-zinc-200">
                                          {(
                                            [
                                              { key: "cycloramaClean", label: "Ciclorama branco limpo/íntegro" },
                                              { key: "flashesTested", label: "3 Tochas Godox + rádio OK" },
                                              { key: "propsOk", label: "Cenários e mobiliário OK" },
                                              { key: "checkInDone", label: "Vistoria de Entrada conferida" },
                                              { key: "checkOutDone", label: "Vistoria de Saída conferida" },
                                            ] as const
                                          ).map((item) => (
                                            <label
                                              key={item.key}
                                              className="flex items-center gap-2 bg-stone-900 border border-white/10 rounded-md px-2.5 py-2 cursor-pointer select-none"
                                            >
                                              <input
                                                type="checkbox"
                                                checked={Boolean(inspectionDraft[item.key])}
                                                onChange={(e) =>
                                                  setInspectionDraft({
                                                    ...inspectionDraft,
                                                    [item.key]: e.target.checked,
                                                  })
                                                }
                                                className="accent-emerald-500"
                                              />
                                              <span className="text-[11px]">{item.label}</span>
                                            </label>
                                          ))}
                                        </div>
                                        <div className="flex flex-col sm:flex-row gap-2">
                                          <input
                                            type="text"
                                            value={inspectionDraft.notes || ""}
                                            onChange={(e) =>
                                              setInspectionDraft({ ...inspectionDraft, notes: e.target.value })
                                            }
                                            placeholder="Observações da vistoria (ex: fundo retocado, equipamento entregue ok)..."
                                            className="flex-1 bg-stone-900 border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                                          />
                                          <button
                                            type="button"
                                            disabled={savingInspection}
                                            onClick={handleSaveInspection}
                                            className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3.5 py-1.5 rounded-md cursor-pointer disabled:opacity-50 shrink-0"
                                          >
                                            {savingInspection ? "Salvando..." : "Salvar Vistoria"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setInspectingBookingId(null);
                                              setInspectionDraft(null);
                                            }}
                                            className="bg-stone-800 hover:bg-stone-700 text-zinc-300 text-xs px-3 py-1.5 rounded-md cursor-pointer shrink-0"
                                          >
                                            Fechar
                                          </button>
                                        </div>
                                      </div>
                                    )}

                                    {/* Status Quick-Switch Footer */}
                                    <div className="border-t border-white/5 pt-2.5 flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[10px] font-mono text-zinc-500 uppercase mr-1">Status:</span>
                                      {["Simulada", "Pendente", "Reservada", "Concluída", "Cancelada"].map((st) => (
                                        <button
                                          key={st}
                                          type="button"
                                          onClick={async () => {
                                            await updateDoc(
                                              doc(db, "bookings", b.id),
                                              cleanFirestoreData({ status: st, updatedAt: new Date().toISOString() })
                                            );
                                            const slotStatus = st === "Concluída" ? "Reservada" : st;
                                            await updateDoc(doc(db, "booked_slots", b.id), { status: slotStatus }).catch(() => {});
                                            showPanelToast(`Status da reserva #${b.id} atualizado para ${st}.`, "info");
                                            if (st === "Concluída" && b.status !== "Concluída") {
                                              handleSendPostSessionEmail(b, true);
                                            }
                                          }}
                                          className={cn(
                                            "text-[10px] font-mono px-2.5 py-1 rounded-md cursor-pointer transition-all",
                                            b.status === st
                                              ? "bg-brand-red text-white font-bold"
                                              : "bg-stone-950 text-zinc-400 hover:text-white border border-white/5"
                                          )}
                                        >
                                          {st}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* ADMIN: USER MANAGEMENT & PHOTOGRAPHER FREQUENCY */}
                    {activeTab === "admin-users" && (
                      <div className="space-y-6">
                        <div>
                          <h5 className="font-display font-bold text-xs uppercase tracking-widest text-emerald-400 flex items-center gap-2">
                            <Users size={16} /> Gestão de Usuários & Estatísticas por Fotógrafo
                          </h5>
                          <p className="text-zinc-400 text-xs font-sans mt-1">
                            Acompanhe quantas vezes o mesmo fotógrafo locou, histórico completo de reservas, bloqueios de conta e exclusão.
                          </p>
                        </div>

                        {/* Top Frequency Summary Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <div className="bg-stone-900 border border-white/5 p-4 rounded text-left">
                            <span className="font-mono text-[9px] text-zinc-500 uppercase block">Total Usuários</span>
                            <span className="font-mono text-xl font-bold text-white block mt-1">{usersList.length}</span>
                          </div>
                          <div className="bg-stone-900 border border-white/5 p-4 rounded text-left">
                            <span className="font-mono text-[9px] text-zinc-500 uppercase block">Total Locações</span>
                            <span className="font-mono text-xl font-bold text-emerald-400 block mt-1">{allBookings.length}</span>
                          </div>
                          <div className="bg-stone-900 border border-white/5 p-4 rounded text-left">
                            <span className="font-mono text-[9px] text-zinc-500 uppercase block">Fotógrafos Recorrentes</span>
                            <span className="font-mono text-xl font-bold text-amber-400 block mt-1">
                              {userFrequencyMap.filter(u => u.count > 1).length}
                            </span>
                          </div>
                          <div className="bg-stone-900 border border-white/5 p-4 rounded text-left">
                            <span className="font-mono text-[9px] text-zinc-500 uppercase block">Faturamento Geral</span>
                            <span className="font-mono text-base font-bold text-brand-red block mt-1">
                              R$ {allBookings.reduce((sum, b) => sum + (b.totalPrice || 0), 0).toFixed(2)}
                            </span>
                          </div>
                        </div>

                        {/* Search Filter Bar */}
                        <div className="relative">
                          <Search size={16} className="absolute left-3.5 top-3 text-zinc-500" />
                          <input
                            type="text"
                            value={userSearchQuery}
                            onChange={(e) => setUserSearchQuery(e.target.value)}
                            placeholder="Buscar fotógrafo por nome, e-mail ou telefone..."
                            className="w-full bg-stone-900 border border-white/10 pl-10 pr-4 py-2.5 rounded text-xs text-white focus:outline-none focus:border-emerald-400"
                          />
                        </div>

                        {/* Photographer Rental Frequency Ranking Table */}
                        <div className="bg-stone-900 border border-white/10 rounded overflow-hidden space-y-3 p-4">
                          <h6 className="font-mono text-[10px] text-zinc-400 uppercase font-bold tracking-wider">
                            Ranking de Frequência de Locação por Fotógrafo:
                          </h6>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left font-mono text-xs text-zinc-300">
                              <thead className="bg-stone-950 text-zinc-500 text-[9px] uppercase">
                                <tr>
                                  <th className="p-2.5">Fotógrafo / Cliente</th>
                                  <th className="p-2.5">Contato</th>
                                  <th className="p-2.5 text-center">Nº de Locações</th>
                                  <th className="p-2.5 text-right">Total Investido</th>
                                  <th className="p-2.5 text-right">Última Locação</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/5">
                                {userFrequencyMap
                                  .filter(u => u.name.toLowerCase().includes(userSearchQuery.toLowerCase()) || u.email.toLowerCase().includes(userSearchQuery.toLowerCase()))
                                  .map((f, idx) => (
                                    <tr key={idx} className="hover:bg-white/[0.02]">
                                      <td className="p-2.5 font-bold text-white">
                                        {f.name}
                                        <span className="block text-[9px] text-zinc-500 font-normal">{f.email}</span>
                                      </td>
                                      <td className="p-2.5 text-zinc-400">{f.phone}</td>
                                      <td className="p-2.5 text-center font-bold text-emerald-400 bg-emerald-950/20 rounded">
                                        {f.count}x
                                      </td>
                                      <td className="p-2.5 text-right font-bold text-brand-red">
                                        R$ {f.totalSpent.toFixed(2)}
                                      </td>
                                      <td className="p-2.5 text-right text-zinc-400">{f.lastDate}</td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* Registered Users List & Role / Block / Delete Controls */}
                        <div className="bg-stone-900 border border-white/10 rounded p-4 space-y-3">
                          <h6 className="font-mono text-[10px] text-zinc-400 uppercase font-bold tracking-wider">
                            Controle de Acessos, Bloqueio e Exclusão de Contas:
                          </h6>
                          <div className="space-y-2">
                            {usersList.map((u) => (
                              <div key={u.id} className="bg-stone-950 p-3 rounded border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-white block">{u.name || "Fotógrafo / Cliente"}</span>
                                    {u.isBlocked && (
                                      <span className="bg-red-950 text-red-400 border border-red-500/40 text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-bold">
                                        BLOQUEADO
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[10px] text-zinc-500 font-mono block mt-0.5">{u.email} • {u.phone || "Sem telefone"}</span>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    onClick={() => handleToggleUserAdmin(u.id, u.role)}
                                    className={cn(
                                      "px-2.5 py-1 rounded text-[9px] font-mono uppercase font-bold border transition-all cursor-pointer",
                                      u.role === "admin" ? "bg-purple-950 text-purple-400 border-purple-500/30" : "bg-stone-900 text-zinc-400 border-white/10 hover:text-white"
                                    )}
                                    title="Alternar entre Administrador e Cliente"
                                  >
                                    {u.role === "admin" ? "ADMIN" : "CLIENTE"}
                                  </button>
                                  <button
                                    onClick={() => handleToggleUserBlock(u.id, u.name || u.email, u.isBlocked)}
                                    className={cn(
                                      "px-2.5 py-1 rounded text-[9px] font-mono uppercase font-bold border transition-all cursor-pointer flex items-center gap-1",
                                      u.isBlocked 
                                        ? "bg-amber-950 text-amber-400 border-amber-500/30 hover:bg-amber-900" 
                                        : "bg-red-950/60 text-red-400 border-red-500/30 hover:bg-red-900"
                                    )}
                                    title={u.isBlocked ? "Desbloquear usuário" : "Bloquear usuário"}
                                  >
                                    <Lock size={10} />
                                    {u.isBlocked ? "DESBLOQUEAR" : "BLOQUEAR"}
                                  </button>
                                  <button
                                    onClick={() => handleDeleteUser(u.id, u.name || "Sem Nome", u.email)}
                                    className="bg-stone-900 hover:bg-red-950 text-red-400 border border-red-500/30 hover:border-red-500/60 px-2.5 py-1 rounded text-[9px] font-mono uppercase font-bold flex items-center gap-1 cursor-pointer transition-all"
                                    title="Excluir cadastro do usuário"
                                  >
                                    <Trash2 size={10} />
                                    EXCLUIR
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ADMIN: HERO BANNER CMS */}
                    {activeTab === "admin-hero" && (
                      <div className="space-y-6">
                        <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                        <div>
                          <h5 className="font-display font-bold text-xs uppercase tracking-widest text-[#d93838]">Controle Total da Seção Banner Hero</h5>
                          <p className="text-zinc-400 text-xs font-sans mt-1">Altere o título principal, textos em destaque, imagem de fundo e botões da página inicial.</p>
                        </div>

                        {heroSaveSuccess && (
                          <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 p-3 rounded text-xs flex items-center gap-2">
                            <CheckCircle2 size={16} /> {heroSaveSuccess}
                          </div>
                        )}

                        <div className="space-y-4 text-xs">
                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Título Linha 1</label>
                            <input
                              type="text"
                              value={heroSettings.title1}
                              onChange={(e) => setHeroSettings({ ...heroSettings, title1: e.target.value })}
                              className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                            />
                          </div>

                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Título Linha 2 (Destaque Colorido)</label>
                            <input
                              type="text"
                              value={heroSettings.title2}
                              onChange={(e) => setHeroSettings({ ...heroSettings, title2: e.target.value })}
                              className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                            />
                          </div>

                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Selo / Badge de Topo</label>
                            <input
                              type="text"
                              value={heroSettings.badge}
                              onChange={(e) => setHeroSettings({ ...heroSettings, badge: e.target.value })}
                              className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                            />
                          </div>

                          <div>
                            <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Descrição / Subtítulo Hero</label>
                            <textarea
                              rows={3}
                              value={heroSettings.description}
                              onChange={(e) => setHeroSettings({ ...heroSettings, description: e.target.value })}
                              className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red"
                            />
                          </div>

                          {/* UPLOAD & GESTÃO DE FOTOS DO CARROSSEL HERO (ATÉ 10 FOTOS COM CONVERSÃO WEBP AUTOMÁTICA) */}
                          <div className="bg-stone-950 p-4 sm:p-5 rounded border border-white/10 space-y-4 text-xs">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <div>
                                <span className="font-mono text-xs text-white uppercase font-bold flex items-center gap-2">
                                  <ImageIcon size={16} className="text-[#d93838]" /> Carrossel de Fotos do Banner Hero ({heroSettings.heroPhotos.length}/10 Fotos)
                                </span>
                                <p className="text-zinc-400 text-[11px] mt-0.5 font-sans">
                                  Anexe até 10 fotos. Todas as imagens enviadas são convertidas automaticamente em **WebP ultra-otimizado** e geram versão leve para dispositivos móveis.
                                </p>
                              </div>
                              <span className="text-[10px] font-mono bg-stone-900 border border-white/10 text-emerald-400 px-2.5 py-1 rounded flex items-center gap-1">
                                <Sparkles size={12} /> Auto-conversão WebP Ativa
                              </span>
                            </div>

                            {/* Área de Seleção e Soltar de Arquivos */}
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                              <div className="md:col-span-8">
                                <label
                                  onDragOver={(e) => e.preventDefault()}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    if (e.dataTransfer.files) {
                                      handleHeroBannerFilesSelected(e.dataTransfer.files);
                                    }
                                  }}
                                  className="border-2 border-dashed border-white/15 hover:border-[#d93838]/60 bg-stone-900/80 p-4 rounded text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1 block"
                                >
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    disabled={isUploadingHeroBanner || heroSettings.heroPhotos.length >= 10}
                                    onChange={(e) => {
                                      if (e.target.files) {
                                        handleHeroBannerFilesSelected(e.target.files);
                                        e.target.value = "";
                                      }
                                    }}
                                    className="hidden"
                                  />
                                  <div className="flex items-center gap-2 text-zinc-300 font-medium text-xs">
                                    <Upload size={16} className="text-[#d93838]" />
                                    <span>Clique para selecionar ou arraste até 10 fotos (JPG, PNG, WebP)</span>
                                  </div>
                                  <p className="text-[10px] font-mono text-zinc-500">
                                    Conversão automática instantânea para WebP HD + WebP Mobile.
                                  </p>
                                </label>
                              </div>

                              <div className="md:col-span-4">
                                <label className="block w-full">
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    disabled={isUploadingHeroBanner || heroSettings.heroPhotos.length >= 10}
                                    onChange={(e) => {
                                      if (e.target.files) {
                                        handleHeroBannerFilesSelected(e.target.files);
                                        e.target.value = "";
                                      }
                                    }}
                                    className="hidden"
                                  />
                                  <div className={cn(
                                    "w-full bg-[#d93838] hover:bg-red-700 text-white font-mono text-xs uppercase font-bold py-3 px-4 rounded transition-all cursor-pointer flex items-center justify-center gap-2 shadow-md shadow-[#d93838]/20 text-center",
                                    (isUploadingHeroBanner || heroSettings.heroPhotos.length >= 10) && "opacity-50 cursor-not-allowed"
                                  )}>
                                    {isUploadingHeroBanner ? (
                                      <>
                                        <RefreshCw size={14} className="animate-spin" />
                                        Otimizando WebP...
                                      </>
                                    ) : (
                                      <>
                                        <Camera size={15} />
                                        Anexar Fotos ({heroSettings.heroPhotos.length}/10)
                                      </>
                                    )}
                                  </div>
                                </label>
                              </div>
                            </div>

                            {/* Lista de Fotos do Carrossel Hero */}
                            <div className="space-y-3 pt-2">
                              <span className="font-mono text-[10px] text-zinc-400 uppercase font-bold block">
                                Fotos Cadastradas no Carrossel (Arraste ou use os botões para reordenar):
                              </span>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[480px] overflow-y-auto pr-1">
                                {heroSettings.heroPhotos.map((photo, idx) => (
                                  <div key={idx} className="bg-stone-900 p-3 rounded border border-white/10 flex gap-3 items-start group hover:border-[#d93838]/50 transition-all">
                                    {/* Preview Thumbnail */}
                                    <div className="relative w-20 h-16 rounded overflow-hidden bg-black flex-shrink-0 border border-white/10">
                                      <img src={photo.url} alt={photo.caption || "Hero Banner"} className="w-full h-full object-cover" />
                                      <span className="absolute top-1 left-1 bg-black/80 text-[#d93838] font-mono text-[9px] px-1.5 py-0.5 rounded font-bold border border-white/10">
                                        #{idx + 1}
                                      </span>
                                    </div>

                                    {/* Controls & Inputs */}
                                    <div className="flex-grow space-y-1.5 min-w-0">
                                      <input
                                        type="text"
                                        value={photo.caption || ""}
                                        onChange={(e) => {
                                          const updated = [...heroSettings.heroPhotos];
                                          updated[idx].caption = e.target.value;
                                          setHeroSettings({ ...heroSettings, heroPhotos: updated });
                                        }}
                                        placeholder="Legenda / Título da foto no carrossel..."
                                        className="w-full bg-stone-950 border border-white/10 p-1.5 rounded text-white text-xs font-medium focus:outline-none focus:border-[#d93838]"
                                      />

                                      <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 pt-0.5">
                                        <span className="truncate max-w-[120px] text-emerald-400">
                                          ✓ WebP Otimizado
                                        </span>
                                        <div className="flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() => handleMoveHeroPhoto(idx, "up")}
                                            disabled={idx === 0}
                                            className="px-1.5 py-0.5 bg-stone-800 hover:bg-stone-700 disabled:opacity-30 rounded text-zinc-300"
                                            title="Mover para cima"
                                          >
                                            ▲
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleMoveHeroPhoto(idx, "down")}
                                            disabled={idx === heroSettings.heroPhotos.length - 1}
                                            className="px-1.5 py-0.5 bg-stone-800 hover:bg-stone-700 disabled:opacity-30 rounded text-zinc-300"
                                            title="Mover para baixo"
                                          >
                                            ▼
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveHeroPhoto(idx)}
                                            className="p-1 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded ml-1"
                                            title="Remover foto"
                                          >
                                            <Trash2 size={12} />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Texto Botão Principal</label>
                              <input
                                type="text"
                                value={heroSettings.btnPrimary}
                                onChange={(e) => setHeroSettings({ ...heroSettings, btnPrimary: e.target.value })}
                                className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Texto Botão Secundário</label>
                              <input
                                type="text"
                                value={heroSettings.btnSecondary}
                                onChange={(e) => setHeroSettings({ ...heroSettings, btnSecondary: e.target.value })}
                                className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono"
                              />
                            </div>
                          </div>

                          <button
                            onClick={handleSaveHeroSettings}
                            className="bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase px-6 py-3 rounded font-bold transition-all cursor-pointer flex items-center gap-2"
                          >
                            <CheckCircle2 size={16} /> Salvar Alterações do Banner Hero
                          </button>
                        </div>
                      </div>

                      {/* SEÇÃO CONCEITO & VÍDEOS DA LOCAÇÃO CMS */}
                      <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                        <div>
                          <div className="flex items-center gap-2">
                            <Video className="text-[#d93838]" size={18} />
                            <h5 className="font-display font-bold text-xs uppercase tracking-widest text-[#d93838]">
                              Seção Conceito & Vídeos da Locação (Até 5 Vídeos)
                            </h5>
                          </div>
                          <p className="text-zinc-400 text-xs font-sans mt-1">
                            Cadastre até 5 vídeos da locação para alternar automaticamente na página principal, e edite todos os textos da seção sobre nós.
                          </p>
                        </div>

                        {conceptSaveSuccess && (
                          <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 p-3 rounded text-xs flex items-center gap-2">
                            <CheckCircle2 size={16} /> {conceptSaveSuccess}
                          </div>
                        )}

                        <div className="space-y-6 text-xs">
                          {/* VÍDEOS CAROUSEL MANAGEMENT */}
                          <div className="p-4 bg-stone-950/70 border border-white/10 rounded space-y-4">
                            <div className="flex items-center justify-between">
                              <label className="text-xs font-bold text-white uppercase font-mono flex items-center gap-2">
                                <Video size={14} className="text-amber-400" /> Vídeos da Locação ({conceptSettings.videoUrls.length}/5)
                              </label>
                              {conceptSettings.videoUrls.length < 5 && (
                                <button
                                  type="button"
                                  onClick={handleAddVideoUrlField}
                                  className="bg-white/10 hover:bg-white/20 text-white font-mono text-[10px] uppercase px-3 py-1.5 rounded flex items-center gap-1 transition-all cursor-pointer"
                                >
                                  <Plus size={12} /> Adicionar Vídeo
                                </button>
                              )}
                            </div>

                            <div className="space-y-3">
                              {conceptSettings.videoUrls.map((url, index) => (
                                <div key={index} className="flex items-center gap-2">
                                  <span className="text-[10px] font-mono text-zinc-500 w-16 shrink-0">
                                    Vídeo #{index + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={url}
                                    onChange={(e) => handleUpdateVideoUrlField(index, e.target.value)}
                                    placeholder="Cole aqui o link do YouTube, Vimeo ou Embed"
                                    className="flex-1 bg-stone-900 border border-white/10 p-2.5 rounded text-white font-mono focus:outline-none focus:border-brand-red text-xs"
                                  />
                                  {conceptSettings.videoUrls.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveVideoUrlField(index)}
                                      className="p-2.5 bg-red-950/50 hover:bg-red-900/80 text-red-400 rounded border border-red-500/20 transition-all cursor-pointer shrink-0"
                                      title="Remover este vídeo"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>

                            <div className="text-[11px] text-zinc-400 bg-white/[0.02] p-3 rounded border border-white/5 space-y-1">
                              <p className="font-semibold text-white">💡 Como funciona a alternância de vídeos?</p>
                              <p>• Se houver apenas 1 vídeo cadastrado, ele é exibido fixo na seção Conceito.</p>
                              <p>• Se cadastrar de 2 até 5 vídeos, o site irá alternar automaticamente entre eles a cada 9 segundos ou pelos botões de navegação do carrossel.</p>
                              <p>• Links do YouTube (normais, shorts ou embed) são formatados e otimizados automaticamente para exibição em iFrame.</p>
                            </div>
                          </div>

                          {/* TEXTOS PRINCIPAIS */}
                          <div className="space-y-3 pt-2">
                            <h6 className="font-bold text-white text-xs uppercase font-mono tracking-wider text-amber-400">
                              Textos Principais da Seção
                            </h6>

                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Selo / Badge</label>
                                <input
                                  type="text"
                                  value={conceptSettings.badge}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, badge: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Título Principal</label>
                                <input
                                  type="text"
                                  value={conceptSettings.title}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, title: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Descrição / Manifesto Sobre Nós</label>
                              <textarea
                                rows={4}
                                value={conceptSettings.description}
                                onChange={(e) => setConceptSettings({ ...conceptSettings, description: e.target.value })}
                                className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white font-mono"
                              />
                            </div>
                          </div>

                          {/* OS 3 PILARES */}
                          <div className="space-y-3 pt-2 border-t border-white/10">
                            <h6 className="font-bold text-white text-xs uppercase font-mono tracking-wider text-amber-400">
                              Os 3 Pilares Fundamentais
                            </h6>

                            <div className="space-y-3">
                              <div className="grid grid-cols-3 gap-2">
                                <div className="col-span-1">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 1 Título</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar1Title}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar1Title: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                                <div className="col-span-2">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 1 Descrição</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar1Desc}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar1Desc: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                <div className="col-span-1">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 2 Título</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar2Title}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar2Title: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                                <div className="col-span-2">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 2 Descrição</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar2Desc}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar2Desc: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                <div className="col-span-1">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 3 Título</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar3Title}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar3Title: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                                <div className="col-span-2">
                                  <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pilar 3 Descrição</label>
                                  <input
                                    type="text"
                                    value={conceptSettings.pillar3Desc}
                                    onChange={(e) => setConceptSettings({ ...conceptSettings, pillar3Desc: e.target.value })}
                                    className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                  />
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* EXPOSIÇÃO FOTOGRÁFICA */}
                          <div className="space-y-3 pt-2 border-t border-white/10">
                            <h6 className="font-bold text-white text-xs uppercase font-mono tracking-wider text-amber-400">
                              Triângulo de Exposição (ISO, Diafragma, Obturador)
                            </h6>

                            <div className="grid grid-cols-3 gap-3">
                              <div className="space-y-2">
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block">ISO Título</label>
                                <input
                                  type="text"
                                  value={conceptSettings.isoTitle}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, isoTitle: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                                <textarea
                                  rows={2}
                                  value={conceptSettings.isoDesc}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, isoDesc: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>

                              <div className="space-y-2">
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block">Diafragma Título</label>
                                <input
                                  type="text"
                                  value={conceptSettings.diafragmaTitle}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, diafragmaTitle: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                                <textarea
                                  rows={2}
                                  value={conceptSettings.diafragmaDesc}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, diafragmaDesc: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>

                              <div className="space-y-2">
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block">Obturador Título</label>
                                <input
                                  type="text"
                                  value={conceptSettings.obturadorTitle}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, obturadorTitle: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                                <textarea
                                  rows={2}
                                  value={conceptSettings.obturadorDesc}
                                  onChange={(e) => setConceptSettings({ ...conceptSettings, obturadorDesc: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={handleSaveConceptSettings}
                            className="w-full bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase py-3.5 rounded font-bold transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg"
                          >
                            <Check size={16} /> Salvar Seção Conceito & Vídeos da Locação
                          </button>
                        </div>
                      </div>
                    </div>
                    )}

                    {/* ADMIN: NOSSO ESPAÇO CMS */}
                    {activeTab === "admin-spaces" && (
                      <div className="space-y-8">
                        
                        {/* HEADER DA SEÇÃO NOSSO ESPAÇO */}
                        <div className="bg-stone-900 border border-[#d93838]/30 p-6 rounded space-y-2">
                          <div className="flex items-center justify-between">
                            <h5 className="font-display font-bold text-sm uppercase tracking-widest text-[#d93838] flex items-center gap-2">
                              <Camera size={18} /> Gestão Completa da Seção "Nosso Espaço"
                            </h5>
                            <span className="bg-[#d93838]/10 text-[#d93838] text-[10px] font-mono px-2.5 py-1 rounded border border-[#d93838]/30 font-bold">
                              {spacePhotos.length} Fotos no Carrossel
                            </span>
                          </div>
                          <p className="text-zinc-400 text-xs font-sans">
                            Gerencie o carrossel de fotos (adicionar, remover, editar e reordenar fotos), altere textos de apresentação, valores de hora/diária, regras do estúdio e links para download do manual.
                          </p>
                        </div>

                        {/* BLOCO 1: CARROSSEL DE FOTOS */}
                        <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
                            <div>
                              <h6 className="font-display font-bold text-xs uppercase tracking-widest text-white flex items-center gap-2">
                                <ImageIcon size={16} className="text-[#d93838]" /> Galeria & Carrossel de Fotos do Estúdio
                              </h6>
                              <p className="text-zinc-400 text-[11px] mt-0.5">
                                Anexe fotos do seu dispositivo (computador/celular), edite legendas ou reordene a exibição no carrossel.
                              </p>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={handleResetGalleryToDefault}
                                className="bg-stone-950 hover:bg-stone-800 text-zinc-400 hover:text-white border border-white/10 text-[10px] font-mono px-3 py-2 rounded transition-all cursor-pointer"
                              >
                                Restaurar 28 Fotos Originais
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveSpaceGallery}
                                className="bg-[#d93838] hover:bg-red-700 text-white font-mono text-xs uppercase font-bold px-4 py-2 rounded transition-all cursor-pointer flex items-center gap-1.5 shadow-md shadow-[#d93838]/20"
                              >
                                <Check size={14} /> Salvar Galeria ({spacePhotos.length})
                              </button>
                            </div>
                          </div>

                          {gallerySaveMsg && (
                            <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded text-xs font-mono flex items-center gap-2">
                              <CheckCircle2 size={16} /> {gallerySaveMsg}
                            </div>
                          )}

                          {/* Seção de Upload Direto de Fotos */}
                          <div className="bg-stone-950 p-4 sm:p-5 rounded border border-white/10 space-y-4 text-xs">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <span className="font-mono text-[11px] text-white uppercase font-bold flex items-center gap-2">
                                <Upload size={16} className="text-[#d93838]" /> Upload & Anexo de Fotos do Estúdio
                              </span>
                              <span className="text-[10px] font-mono text-zinc-500">
                                Formatos aceitos: JPG, PNG, WebP, GIF
                              </span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                              <div className="md:col-span-8">
                                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">
                                  Legenda Padrão para Novas Fotos (Opcional)
                                </label>
                                <input
                                  type="text"
                                  value={newPhotoCaption}
                                  onChange={(e) => setNewPhotoCaption(e.target.value)}
                                  placeholder="Ex: Fundo Infinito, Sala Principal, Equipamentos..."
                                  className="w-full bg-stone-900 border border-white/10 p-2.5 rounded text-white text-xs focus:border-[#d93838] focus:outline-none"
                                />
                              </div>

                              <div className="md:col-span-4">
                                <label className="block w-full">
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    disabled={isUploadingPhoto}
                                    onChange={(e) => {
                                      if (e.target.files) {
                                        handlePhotoFilesSelected(e.target.files);
                                        e.target.value = "";
                                      }
                                    }}
                                    className="hidden"
                                  />
                                  <div className={cn(
                                    "w-full bg-[#d93838] hover:bg-red-700 text-white font-mono text-xs uppercase font-bold py-2.5 px-4 rounded transition-all cursor-pointer flex items-center justify-center gap-2 shadow-md shadow-[#d93838]/20 text-center",
                                    isUploadingPhoto && "opacity-50 cursor-wait"
                                  )}>
                                    {isUploadingPhoto ? (
                                      <>
                                        <RefreshCw size={14} className="animate-spin" />
                                        Processando Fotos...
                                      </>
                                    ) : (
                                      <>
                                        <Upload size={15} />
                                        Selecionar Foto(s)
                                      </>
                                    )}
                                  </div>
                                </label>
                              </div>
                            </div>

                            {/* Drop Zone Interativa */}
                            <div
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                if (e.dataTransfer.files) {
                                  handlePhotoFilesSelected(e.dataTransfer.files);
                                }
                              }}
                              onClick={() => {
                                const fileInput = document.getElementById("gallery-photo-file-input");
                                if (fileInput) fileInput.click();
                              }}
                              className="border-2 border-dashed border-white/15 hover:border-[#d93838]/50 bg-stone-900/60 p-5 rounded text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-2"
                            >
                              <input
                                id="gallery-photo-file-input"
                                type="file"
                                accept="image/*"
                                multiple
                                disabled={isUploadingPhoto}
                                onChange={(e) => {
                                  if (e.target.files) {
                                    handlePhotoFilesSelected(e.target.files);
                                    e.target.value = "";
                                  }
                                }}
                                className="hidden"
                              />
                              <div className="w-10 h-10 rounded-full bg-stone-800 text-[#d93838] flex items-center justify-center border border-white/10">
                                <Camera size={20} />
                              </div>
                              <div className="space-y-0.5">
                                <p className="text-white font-medium text-xs">Clique ou arraste e solte arquivos de imagem aqui</p>
                                <p className="text-zinc-500 font-mono text-[10px]">Suporta múltiplos arquivos simultâneos. As fotos serão otimizadas e anexadas ao carrossel.</p>
                              </div>
                            </div>
                          </div>

                          {/* Filtro de Fotos */}
                          <div className="flex items-center justify-between gap-3 bg-stone-950 p-3 rounded border border-white/5 text-xs">
                            <div className="flex items-center gap-2 text-zinc-400 font-mono text-[11px] w-full max-w-xs">
                              <Search size={14} />
                              <input
                                type="text"
                                value={photoFilter}
                                onChange={(e) => setPhotoFilter(e.target.value)}
                                placeholder="Filtrar fotos por legenda..."
                                className="bg-transparent text-white border-none focus:outline-none w-full"
                              />
                            </div>
                            <span className="text-[10px] font-mono text-zinc-500 whitespace-nowrap">
                              Exibindo {spacePhotos.filter(p => !photoFilter || p.caption.toLowerCase().includes(photoFilter.toLowerCase())).length} de {spacePhotos.length} fotos
                            </span>
                          </div>

                          {/* Lista Grid de Fotos do Carrossel */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[600px] overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-zinc-700 scrollbar-track-stone-950">
                            {spacePhotos
                              .map((photo, origIdx) => ({ photo, origIdx }))
                              .filter(({ photo }) => !photoFilter || photo.caption.toLowerCase().includes(photoFilter.toLowerCase()))
                              .map(({ photo, origIdx }) => (
                                <div key={origIdx} className="bg-stone-950 p-3.5 rounded border border-white/10 flex gap-3 text-xs items-start group hover:border-[#d93838]/40 transition-all">
                                  {/* Thumbnail Preview */}
                                  <div className="w-24 h-20 bg-stone-900 rounded overflow-hidden shrink-0 border border-white/10 relative flex items-center justify-center">
                                    {substitutingPhotoIdx === origIdx ? (
                                      <div className="flex flex-col items-center justify-center gap-1 text-[10px] font-mono text-zinc-300 p-1 text-center bg-stone-950/95 w-full h-full">
                                        <RefreshCw size={14} className="animate-spin text-[#d93838]" />
                                        <span className="text-[8px] font-bold text-[#d93838]">Salvando...</span>
                                      </div>
                                    ) : photo.url ? (
                                      <img
                                        key={`${photo.url}-${origIdx}`}
                                        src={photo.url}
                                        alt={photo.caption || `Foto #${origIdx + 1}`}
                                        className="w-full h-full object-cover transition-all duration-200"
                                        loading="lazy"
                                        onError={(e) => {
                                          const target = e.currentTarget;
                                          const fallback = DEFAULT_PRISMA_PHOTOS[origIdx]?.url || "https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?w=400&q=80";
                                          if (target.src !== fallback) {
                                            target.src = fallback;
                                          }
                                        }}
                                      />
                                    ) : (
                                      <div className="flex flex-col items-center justify-center text-zinc-600 gap-0.5">
                                        <ImageIcon size={16} />
                                        <span className="text-[8px] font-mono">Sem foto</span>
                                      </div>
                                    )}
                                    <span className="absolute top-1 left-1 bg-black/80 text-[8px] font-mono px-1.5 py-0.5 rounded text-white border border-white/10">
                                      #{origIdx + 1}
                                    </span>
                                    {photoSubstitutionSuccessIdx === origIdx && (
                                      <span className="absolute bottom-1 right-1 bg-emerald-500/90 text-[8px] font-mono px-1 py-0.5 rounded text-white font-bold flex items-center gap-0.5 animate-pulse">
                                        <Check size={9} /> Salva
                                      </span>
                                    )}
                                  </div>

                                  {/* Inputs & Controls */}
                                  <div className="flex-grow space-y-2">
                                    <input
                                      type="text"
                                      value={photo.caption}
                                      onChange={(e) => {
                                        const updated = [...spacePhotos];
                                        updated[origIdx].caption = e.target.value;
                                        setSpacePhotos(updated);
                                      }}
                                      onBlur={async () => {
                                        try {
                                          const sanitized = sanitizePhotoList(spacePhotos);
                                          await setDoc(doc(db, "site_settings", "spaces_gallery"), cleanFirestoreData({
                                            photos: sanitized,
                                            updatedAt: new Date().toISOString()
                                          }));
                                        } catch (e) {
                                          console.error("Error auto-saving caption:", e);
                                        }
                                      }}
                                      placeholder="Legenda da Foto..."
                                      className="w-full bg-stone-900 border border-white/10 p-1.5 rounded text-white font-medium text-xs focus:border-[#d93838] focus:outline-none"
                                    />

                                    <div className="flex items-center justify-between gap-2 pt-1">
                                      <label className={cn(
                                        "cursor-pointer bg-stone-900 hover:bg-stone-800 border border-white/10 text-zinc-300 px-2.5 py-1 rounded text-[10px] font-mono flex items-center gap-1 transition-all",
                                        substitutingPhotoIdx === origIdx && "opacity-60 cursor-wait pointer-events-none border-[#d93838]/50"
                                      )}>
                                        {substitutingPhotoIdx === origIdx ? (
                                          <>
                                            <RefreshCw size={12} className="animate-spin text-[#d93838]" />
                                            <span className="text-[#d93838] font-bold">Salvando...</span>
                                          </>
                                        ) : photoSubstitutionSuccessIdx === origIdx ? (
                                          <>
                                            <Check size={12} className="text-emerald-400" />
                                            <span className="text-emerald-400 font-bold">Salva!</span>
                                          </>
                                        ) : (
                                          <>
                                            <Upload size={12} className="text-[#d93838]" />
                                            <span>Substituir Foto</span>
                                          </>
                                        )}
                                        <input
                                          type="file"
                                          accept="image/*"
                                          disabled={substitutingPhotoIdx === origIdx}
                                          className="hidden"
                                          onChange={async (e) => {
                                            if (e.target.files && e.target.files[0]) {
                                              const file = e.target.files[0];
                                              e.target.value = "";
                                              await handleSubstitutePhoto(origIdx, file);
                                            }
                                          }}
                                        />
                                      </label>

                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={origIdx === 0}
                                          onClick={() => handleMovePhoto(origIdx, 'up')}
                                          className="p-1 text-zinc-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer font-mono text-[10px] bg-stone-900 rounded border border-white/5"
                                          title="Mover para cima/anterior"
                                        >
                                          ▲ Mover
                                        </button>
                                        <button
                                          type="button"
                                          disabled={origIdx === spacePhotos.length - 1}
                                          onClick={() => handleMovePhoto(origIdx, 'down')}
                                          className="p-1 text-zinc-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer font-mono text-[10px] bg-stone-900 rounded border border-white/5"
                                          title="Mover para baixo/próxima"
                                        >
                                          ▼ Mover
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRemovePhotoFromGallery(origIdx)}
                                          className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded transition-all cursor-pointer ml-1"
                                          title="Remover foto do carrossel"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              ))}
                          </div>

                          <div className="pt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleSaveSpaceGallery()}
                              className="bg-[#d93838] hover:bg-red-700 text-white font-mono text-xs uppercase font-bold px-6 py-3 rounded transition-all cursor-pointer flex items-center gap-2 shadow-lg shadow-[#d93838]/20"
                            >
                              <Check size={16} /> Salvar Alterações no Carrossel
                            </button>
                          </div>
                        </div>

                        {/* BLOCO 2: INFORMAÇÕES E TEXTOS DO ESTÚDIO */}
                        <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-6">
                          <div>
                            <h6 className="font-display font-bold text-xs uppercase tracking-widest text-white flex items-center gap-2 border-b border-white/10 pb-3">
                              <FileText size={16} className="text-[#d93838]" /> Textos, Especificações & Tabela de Preços
                            </h6>
                            <p className="text-zinc-400 text-xs mt-2">
                              Altere os nomes, descrições do estúdio, capacidade, tarifas e links de download do manual.
                            </p>
                          </div>

                          {spaceSaveMsg && (
                            <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded text-xs font-mono flex items-center gap-2">
                              <CheckCircle2 size={16} /> {spaceSaveMsg}
                            </div>
                          )}

                          <form onSubmit={handleSaveSpaceSettings} className="space-y-4 text-xs">
                            
                            {/* Nomes e Subtítulos */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                  Nome Principal do Estúdio
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={spaceSettings.name}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, name: e.target.value })}
                                  placeholder="ex: Triângulo Estúdio"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                  Subtítulo do Card do Estúdio
                                </label>
                                <input
                                  type="text"
                                  value={spaceSettings.subtitle}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, subtitle: e.target.value })}
                                  placeholder="ex: O infinito branco e iluminação profissional"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white"
                                />
                              </div>
                            </div>

                            {/* Badge e Descrição do Cabeçalho */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                  Selo/Badge Superior
                                </label>
                                <input
                                  type="text"
                                  value={spaceSettings.headerBadge}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, headerBadge: e.target.value })}
                                  placeholder="ex: Nosso Espaço"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white"
                                />
                              </div>

                              <div className="md:col-span-2 space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                  Texto de Apresentação Superior
                                </label>
                                <input
                                  type="text"
                                  value={spaceSettings.headerDesc}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, headerDesc: e.target.value })}
                                  placeholder="ex: Um estúdio completo, flexível e totalmente equipado..."
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white"
                                />
                              </div>
                            </div>

                            {/* Descrição Detalhada */}
                            <div className="space-y-1">
                              <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                Descrição Detalhada da Infraestrutura
                              </label>
                              <textarea
                                rows={4}
                                value={spaceSettings.description}
                                onChange={(e) => setSpaceSettings({ ...spaceSettings, description: e.target.value })}
                                placeholder="Descreva os detalhes do ciclorama, pé direito, trilhos de iluminação..."
                                className="w-full bg-stone-950 border border-white/10 p-2.5 rounded text-white leading-relaxed"
                              />
                            </div>

                            {/* Capacidade, Área e Preços */}
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2">
                              <div className="space-y-1">
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">
                                  Capacidade (Pessoas)
                                </label>
                                <input
                                  type="number"
                                  value={spaceSettings.capacity}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, capacity: Number(e.target.value) })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">
                                  Área Útil
                                </label>
                                <input
                                  type="text"
                                  value={spaceSettings.area}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, area: e.target.value })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">
                                  Valor/Hora (R$)
                                </label>
                                <input
                                  type="number"
                                  value={spaceSettings.hourlyRate}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, hourlyRate: Number(e.target.value) })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono text-emerald-400 font-bold"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">
                                  Turno 4h (R$)
                                </label>
                                <input
                                  type="number"
                                  value={spaceSettings.halfDayRate}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, halfDayRate: Number(e.target.value) })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">
                                  Diária 8h (R$)
                                </label>
                                <input
                                  type="number"
                                  value={spaceSettings.fullDayRate}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, fullDayRate: Number(e.target.value) })}
                                  className="w-full bg-stone-950 border border-white/10 p-2 rounded text-white font-mono"
                                />
                              </div>
                            </div>

                            {/* Lista Dinâmica de Diferenciais Inclusos */}
                            <div className="space-y-2 pt-2 border-t border-white/10">
                              <label className="font-mono text-[10px] uppercase text-zinc-400 block font-bold">
                                Diferenciais & Itens Inclusos na Locação:
                              </label>

                              <div className="flex flex-wrap gap-2 mb-2">
                                {spaceSettings.features.map((feat, fIdx) => (
                                  <span key={fIdx} className="bg-stone-950 border border-white/10 text-zinc-200 px-3 py-1 rounded text-xs flex items-center gap-2">
                                    <CheckCircle2 size={12} className="text-[#d93838]" />
                                    {feat}
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveFeatureTag(fIdx)}
                                      className="text-red-400 hover:text-white cursor-pointer ml-1"
                                      title="Remover item"
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>

                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={newFeatureText}
                                  onChange={(e) => setNewFeatureText(e.target.value)}
                                  placeholder="Digite um novo diferencial (ex: Camarim exclusivo, Ar Condicionado...)"
                                  className="flex-grow bg-stone-950 border border-white/10 p-2 rounded text-white text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={handleAddFeatureTag}
                                  className="bg-stone-800 hover:bg-stone-700 text-white font-mono text-xs px-4 py-2 rounded cursor-pointer"
                                >
                                  + Adicionar Diferencial
                                </button>
                              </div>
                            </div>

                            {/* Bloco Manual PDF */}
                            <div className="p-4 bg-stone-950 border border-white/10 rounded space-y-3">
                              <span className="font-mono text-[10px] text-[#d93838] uppercase font-bold block">
                                Bloco do Manual de Instruções (PDF)
                              </span>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                  <label className="font-mono text-[9px] uppercase text-zinc-400 block">Título do Bloco</label>
                                  <input
                                    type="text"
                                    value={spaceSettings.manualTitle}
                                    onChange={(e) => setSpaceSettings({ ...spaceSettings, manualTitle: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2 rounded text-white text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="font-mono text-[9px] uppercase text-zinc-400 block">URL do Arquivo PDF</label>
                                  <input
                                    type="url"
                                    value={spaceSettings.manualUrl}
                                    onChange={(e) => setSpaceSettings({ ...spaceSettings, manualUrl: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2 rounded text-white text-xs font-mono"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="font-mono text-[9px] uppercase text-zinc-400 block">Descrição do Manual</label>
                                <input
                                  type="text"
                                  value={spaceSettings.manualDesc}
                                  onChange={(e) => setSpaceSettings({ ...spaceSettings, manualDesc: e.target.value })}
                                  className="w-full bg-stone-900 border border-white/10 p-2 rounded text-white text-xs"
                                />
                              </div>
                            </div>

                            {/* Bloco Assistência Técnica */}
                            <div className="p-4 bg-stone-950 border border-white/10 rounded space-y-3">
                              <span className="font-mono text-[10px] text-[#d93838] uppercase font-bold block">
                                Bloco de Assistência Técnica
                              </span>
                              <div className="space-y-2">
                                <div>
                                  <label className="font-mono text-[9px] uppercase text-zinc-400 block">Título</label>
                                  <input
                                    type="text"
                                    value={spaceSettings.assistanceTitle}
                                    onChange={(e) => setSpaceSettings({ ...spaceSettings, assistanceTitle: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2 rounded text-white text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="font-mono text-[9px] uppercase text-zinc-400 block">Descrição</label>
                                  <textarea
                                    rows={2}
                                    value={spaceSettings.assistanceDesc}
                                    onChange={(e) => setSpaceSettings({ ...spaceSettings, assistanceDesc: e.target.value })}
                                    className="w-full bg-stone-900 border border-white/10 p-2 rounded text-white text-xs"
                                  />
                                </div>
                              </div>
                            </div>

                            <button
                              type="submit"
                              className="w-full bg-[#d93838] hover:bg-red-700 text-white font-mono text-xs uppercase py-3.5 rounded font-bold transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-[#d93838]/20"
                            >
                              <Check size={16} /> Salvar Informações & Textos do Estúdio
                            </button>
                          </form>
                        </div>

                      </div>
                    )}

                    {/* ADMIN: COWORKING PLANS CMS (FULL CRUD) */}
                    {activeTab === "admin-plans" && (
                      <div className="space-y-6">
                        {/* Header & Active Summary */}
                        <div className="bg-stone-900 border border-white/10 p-5 sm:p-6 rounded-xl space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h5 className="font-display font-bold text-sm uppercase tracking-widest text-[#d93838] flex items-center gap-2">
                                <CreditCard size={16} /> Painel de Controle — Planos Coworking
                              </h5>
                              <p className="text-xs text-zinc-400 mt-1">
                                Edite os planos ativos, altere valores, horas inclusas, benefícios, destaque ou crie/exclua planos. Tudo atualiza o site e a calculadora em tempo real.
                              </p>
                            </div>
                            {isUsingFallbackPlans && (
                              <button
                                type="button"
                                disabled={planBusy}
                                onClick={handleImportDefaultPlans}
                                className="px-3.5 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-mono text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50"
                              >
                                Importar Planos Padrão p/ Banco
                              </button>
                            )}
                          </div>

                          {isUsingFallbackPlans && (
                            <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/25 text-[11px] text-amber-200/90">
                              Os 3 planos padrão (<strong>Standard</strong>, <strong>Professional</strong> e <strong>Elite</strong>) estão ativos no site. Clique em <strong>Editar</strong> em qualquer plano abaixo para personalizá-lo — o banco será sincronizado automaticamente.
                            </div>
                          )}

                          {/* Active Plans List */}
                          <div className="space-y-3 pt-1">
                            <div className="flex items-center justify-between">
                              <h6 className="font-mono text-[10px] text-zinc-400 uppercase font-bold tracking-wider">
                                Planos Cadastrados ({effectiveAdminPlans.length}) •{" "}
                                {effectiveAdminPlans.filter((p) => p.active !== false).length} ativos no site
                              </h6>
                              {editingPlanId && (
                                <button
                                  type="button"
                                  onClick={handleCancelEditPlan}
                                  className="text-[11px] font-mono text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
                                >
                                  + Criar Novo Plano
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                              {effectiveAdminPlans.map((p) => {
                                const isBeingEdited = editingPlanId === p.id;
                                const isActive = p.active !== false;
                                return (
                                  <div
                                    key={p.id}
                                    className={cn(
                                      "rounded-xl p-4 border flex flex-col justify-between gap-4 transition-all",
                                      isBeingEdited
                                        ? "bg-stone-950 border-brand-red ring-1 ring-brand-red/40"
                                        : isActive
                                        ? "bg-stone-950/90 border-white/10"
                                        : "bg-stone-950/40 border-white/5 opacity-70"
                                    )}
                                  >
                                    <div className="space-y-3">
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-[10px] text-zinc-500">#{p.order ?? 1}</span>
                                            <strong className="text-white font-display text-sm uppercase tracking-wider truncate">
                                              {p.name}
                                            </strong>
                                          </div>
                                          <div className="flex items-baseline gap-1 mt-1 font-mono tabular-nums">
                                            <span className="text-xl font-extrabold text-white">R$ {p.price}</span>
                                            <span className="text-[10px] text-zinc-400">/mês</span>
                                            <span className="text-[10px] text-emerald-400 ml-1.5">• {p.includedHours}h inclusas</span>
                                          </div>
                                        </div>
                                        <div className="flex flex-col items-end gap-1 shrink-0">
                                          <span
                                            className={cn(
                                              "px-2 py-0.5 rounded-full font-mono text-[9px] uppercase font-bold border",
                                              isActive
                                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                                : "bg-zinc-800 text-zinc-400 border-white/10"
                                            )}
                                          >
                                            {isActive ? "Ativo" : "Pausado"}
                                          </span>
                                          {p.featured && (
                                            <span className="px-2 py-0.5 rounded-full bg-brand-red/20 text-red-300 border border-brand-red/40 font-mono text-[9px] uppercase font-bold">
                                              ★ {p.badgeText || "Destaque"}
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      <ul className="space-y-1 text-[11px] text-zinc-400 border-t border-white/5 pt-2.5">
                                        {(p.features || []).slice(0, 6).map((feat, idx) => (
                                          <li key={idx} className="flex items-start gap-1.5">
                                            <Check size={12} className="text-brand-red shrink-0 mt-0.5" />
                                            <span className="leading-snug">{feat}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
                                      <button
                                        type="button"
                                        disabled={planBusy}
                                        onClick={() => handleStartEditPlan(p)}
                                        className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[10px] uppercase font-bold transition-all cursor-pointer"
                                      >
                                        <Edit3 size={12} /> Editar
                                      </button>
                                      <button
                                        type="button"
                                        disabled={planBusy}
                                        onClick={() => handleTogglePlanActive(p)}
                                        className={cn(
                                          "flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border font-mono text-[10px] uppercase font-bold transition-all cursor-pointer",
                                          isActive
                                            ? "bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-300"
                                            : "bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300"
                                        )}
                                      >
                                        <Power size={12} /> {isActive ? "Pausar" : "Ativar"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={planBusy}
                                        onClick={() => handleTogglePlanFeatured(p)}
                                        className={cn(
                                          "flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border font-mono text-[10px] uppercase font-bold transition-all cursor-pointer",
                                          p.featured
                                            ? "bg-brand-red/20 border-brand-red/40 text-red-200"
                                            : "bg-stone-900 hover:bg-stone-800 border-white/10 text-zinc-300"
                                        )}
                                      >
                                        <Star size={12} /> {p.featured ? "Remover ★" : "Destacar"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={planBusy}
                                        onClick={() => handleDeletePlan(p)}
                                        className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-500/30 text-red-300 font-mono text-[10px] uppercase font-bold transition-all cursor-pointer"
                                      >
                                        <Trash2 size={12} /> Excluir
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>

                        {/* Create / Edit Plan Form */}
                        <div className="bg-stone-900 border border-white/10 p-5 sm:p-6 rounded-xl space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                            <h5 className="font-display font-bold text-xs uppercase tracking-widest text-white flex items-center gap-2">
                              {editingPlanId ? (
                                <>
                                  <Edit3 size={14} className="text-amber-400" /> Editando Plano:{" "}
                                  <span className="text-amber-300">{newPlanName}</span>
                                </>
                              ) : (
                                <>
                                  <Plus size={14} className="text-emerald-400" /> Incluir Novo Plano de Coworking
                                </>
                              )}
                            </h5>
                            {editingPlanId && (
                              <button
                                type="button"
                                onClick={handleCancelEditPlan}
                                className="px-3 py-1 rounded bg-stone-950 border border-white/15 text-zinc-300 hover:text-white font-mono text-[10px] uppercase cursor-pointer"
                              >
                                Cancelar Edição
                              </button>
                            )}
                          </div>

                          {planSaveMsg && (
                            <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-emerald-300 font-mono text-xs">
                              {planSaveMsg}
                            </div>
                          )}

                          <form onSubmit={handleSavePlan} className="space-y-4 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                  Nome do Plano *
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={newPlanName}
                                  onChange={(e) => setNewPlanName(e.target.value)}
                                  placeholder="Ex: Standard, Master, Creator"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded-lg text-white focus:border-brand-red outline-none"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                  Valor Mensal (R$) *
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  required
                                  value={newPlanPrice}
                                  onChange={(e) => setNewPlanPrice(Number(e.target.value))}
                                  placeholder="400"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded-lg text-white font-mono focus:border-brand-red outline-none"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                  Horas Inclusas / mês *
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={200}
                                  required
                                  value={newPlanHours}
                                  onChange={(e) => setNewPlanHours(Number(e.target.value))}
                                  placeholder="12"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded-lg text-white font-mono focus:border-brand-red outline-none"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                  Ordem no Site
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={99}
                                  value={newPlanOrder}
                                  onChange={(e) => setNewPlanOrder(Number(e.target.value))}
                                  placeholder="1"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded-lg text-white font-mono focus:border-brand-red outline-none"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-stone-950 border border-white/10 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newPlanActive}
                                  onChange={(e) => setNewPlanActive(e.target.checked)}
                                  className="accent-emerald-500 w-4 h-4"
                                />
                                <span className="text-zinc-200 font-mono text-[11px]">
                                  Visível no site (Ativo)
                                </span>
                              </label>

                              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-stone-950 border border-white/10 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newPlanFeatured}
                                  onChange={(e) => setNewPlanFeatured(e.target.checked)}
                                  className="accent-brand-red w-4 h-4"
                                />
                                <span className="text-zinc-200 font-mono text-[11px]">
                                  Destacar plano (Selo ★)
                                </span>
                              </label>

                              <div className="space-y-1">
                                <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                  Texto do Selo de Destaque
                                </label>
                                <input
                                  type="text"
                                  disabled={!newPlanFeatured}
                                  value={newPlanBadgeText}
                                  onChange={(e) => setNewPlanBadgeText(e.target.value)}
                                  placeholder="Mais Escolhido"
                                  className="w-full bg-stone-950 border border-white/10 p-2.5 rounded-lg text-white disabled:opacity-40 focus:border-brand-red outline-none"
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="font-mono text-[10px] uppercase text-zinc-400 block">
                                Benefícios Inclusos (um por linha)
                              </label>
                              <textarea
                                rows={5}
                                value={newPlanFeatures}
                                onChange={(e) => setNewPlanFeatures(e.target.value)}
                                placeholder={"12hrs locação\nSegunda a Domingo das 9hrs às 22hrs\n5% em Workshop\nFundo Colorido\nIluminação pra vídeo"}
                                className="w-full bg-stone-950 border border-white/10 p-3 rounded-lg text-white font-sans leading-relaxed focus:border-brand-red outline-none"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                type="submit"
                                disabled={planBusy}
                                className="bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-wider px-6 py-2.5 rounded-lg font-bold transition-all cursor-pointer disabled:opacity-50"
                              >
                                {planBusy
                                  ? "Salvando..."
                                  : editingPlanId
                                  ? "Salvar Alterações do Plano"
                                  : "Incluir Novo Plano"}
                              </button>
                              {editingPlanId && (
                                <button
                                  type="button"
                                  onClick={handleCancelEditPlan}
                                  className="px-4 py-2.5 rounded-lg border border-white/15 text-zinc-300 hover:text-white font-mono text-xs uppercase cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              )}
                            </div>
                          </form>
                        </div>
                      </div>
                    )}

                    {/* ADMIN: SIMULATOR & HARDWARE ASSETS MANAGEMENT */}
                    {activeTab === "admin-simulator" && (
                      <div className="space-y-6">
                        <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-4">
                          <h5 className="font-display font-bold text-xs uppercase tracking-widest text-amber-400 flex items-center gap-2">
                            <Camera size={16} /> Cadastro e Controle de Ativos (Adicionais de Hardware / Equipamentos)
                          </h5>
                          <p className="text-zinc-400 text-xs font-sans">
                            Cadastre tochas, câmeras, lentes e girafas que entram como adicionais no simulador de locação.
                          </p>

                          {assetSaveMsg && <div className="text-emerald-400 font-mono text-xs">{assetSaveMsg}</div>}

                          <form onSubmit={handleAddEquipment} className="space-y-3 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input type="text" required value={newEquipName} onChange={(e) => setNewEquipName(e.target.value)} placeholder="Nome do Ativo (ex: Kit Tocha Godox SK 400)" className="bg-stone-950 border border-white/10 p-2.5 rounded text-white" />
                              <select value={newEquipCategory} onChange={(e: any) => setNewEquipCategory(e.target.value)} className="bg-stone-950 border border-white/10 p-2.5 rounded text-white">
                                <option value="lighting">Iluminação & LEDs</option>
                                <option value="camera">Câmeras & Lentes</option>
                                <option value="grip">Maquinaria / Tripés</option>
                                <option value="scenery">Cenário & Mobília</option>
                              </select>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input type="number" required value={newEquipPrice} onChange={(e) => setNewEquipPrice(Number(e.target.value))} placeholder="Valor do Adicional (R$)" className="bg-stone-950 border border-white/10 p-2.5 rounded text-white" />
                              <input type="text" value={newEquipDesc} onChange={(e) => setNewEquipDesc(e.target.value)} placeholder="Descrição resumida do item" className="bg-stone-950 border border-white/10 p-2.5 rounded text-white" />
                            </div>

                            <button type="submit" className="bg-amber-500 hover:bg-amber-600 text-black font-mono text-xs uppercase px-5 py-2.5 rounded font-bold cursor-pointer">
                              Cadastrar Novo Ativo no Simulador
                            </button>
                          </form>
                        </div>

                        {/* List of Assets with Availability Toggle */}
                        <div className="bg-stone-900 border border-white/10 p-4 rounded space-y-3">
                          <h6 className="font-mono text-[10px] text-zinc-400 uppercase font-bold">Ativos Disponíveis no Simulador:</h6>
                          <div className="space-y-2">
                            {equipments.map((eq) => (
                              <div key={eq.id} className="bg-stone-950 p-3 rounded border border-white/5 flex items-center justify-between text-xs">
                                <div>
                                  <strong className="text-white block">{eq.name}</strong>
                                  <span className="text-[10px] text-zinc-500 font-mono block">R$ {eq.price},00 • Categoria: {eq.category}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => toggleEquipmentAvailability(eq.id)}
                                    className={cn(
                                      "px-2.5 py-1 rounded text-[9px] font-mono uppercase font-bold border transition-all cursor-pointer",
                                      eq.isAvailable ? "bg-emerald-950 text-emerald-400 border-emerald-500/30" : "bg-red-950 text-red-400 border-red-500/30"
                                    )}
                                  >
                                    {eq.isAvailable ? "DISPONÍVEL" : "MANUTENÇÃO"}
                                  </button>
                                  <button onClick={() => handleDeleteEquipment(eq.id)} className="text-red-400 p-1">
                                    <Trash2 size={16} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ADMIN: TESTIMONIALS MODERATION */}
                    {activeTab === "admin-testimonials" && (
                      <div className="bg-stone-900 border border-white/10 p-6 rounded space-y-4">
                        <h5 className="font-display font-bold text-xs uppercase tracking-widest text-[#d93838]">Moderação dos Depoimentos do Site</h5>
                        <div className="space-y-3">
                          {testimonialsList.map((t) => (
                            <div key={t.id} className="bg-stone-950 p-4 rounded border border-white/5 flex justify-between items-start text-xs">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1 text-amber-400">
                                  {[...Array(t.rating || 5)].map((_, i) => <Star key={i} size={12} className="fill-amber-400" />)}
                                </div>
                                <p className="text-zinc-200 italic">"{t.quote}"</p>
                                <span className="text-zinc-500 font-mono text-[10px] block">— {t.name} ({t.role})</span>
                              </div>
                              <button onClick={async () => await deleteDoc(doc(db, "testimonials", t.id))} className="text-red-400 p-1">
                                <Trash2 size={16} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* ADMIN: CHAT & MESSAGES */}
                    {activeTab === "admin-chat" && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 h-[480px]">
                        <div className="bg-stone-900 border border-white/10 p-3 rounded overflow-y-auto space-y-2">
                          <span className="font-mono text-[9px] text-zinc-500 uppercase block mb-2">Clientes e Fotógrafos:</span>
                          {adminMessagesUsers.map((u) => (
                            <button
                              key={u.uid}
                              onClick={() => { setAdminSelectedUserId(u.uid); setAdminSelectedUserName(u.name || u.email); }}
                              className={cn(
                                "w-full p-2.5 rounded text-left transition-all cursor-pointer block border",
                                adminSelectedUserId === u.uid ? "bg-brand-red text-white border-brand-red" : "bg-stone-950 text-zinc-300 border-white/5 hover:border-white/20"
                              )}
                            >
                              <span className="font-bold text-xs block">{u.name || "Fotógrafo"}</span>
                              <span className="text-[9px] opacity-70 font-mono block">{u.email}</span>
                            </button>
                          ))}
                        </div>

                        <div className="md:col-span-2 bg-stone-900 border border-white/10 p-4 rounded flex flex-col">
                          {adminSelectedUserId ? (
                            <>
                              <h6 className="font-bold text-xs text-white border-b border-white/5 pb-2 mb-3">Conversa com {adminSelectedUserName}</h6>
                              <div className="flex-1 overflow-y-auto space-y-2 p-2 bg-stone-950 rounded border border-white/5">
                                {adminChatMessages.map((m) => (
                                  <div key={m.id} className={cn("max-w-[80%] p-3 rounded text-xs leading-relaxed", m.senderId === "admin" ? "bg-brand-red text-white ml-auto" : "bg-stone-800 text-zinc-200")}>
                                    <p>{m.text}</p>
                                    <span className="text-[8px] opacity-60 font-mono block text-right mt-1">{new Date(m.createdAt).toLocaleTimeString("pt-BR")}</span>
                                  </div>
                                ))}
                                <div ref={adminChatEndRef} />
                              </div>
                              <form onSubmit={async (e) => {
                                e.preventDefault();
                                if (!adminNewMsg.trim()) return;
                                const cleanAdminMsg = sanitizeText(adminNewMsg, 2000);
                                if (!cleanAdminMsg) return;
                                await addDoc(collection(db, "messages"), cleanFirestoreData({
                                  id: "msg-" + Date.now(),
                                  senderId: "admin",
                                  senderName: "Atendimento Triângulo",
                                  recipientId: adminSelectedUserId,
                                  text: cleanAdminMsg,
                                  createdAt: new Date().toISOString()
                                }));
                                setAdminNewMsg("");
                              }} className="flex gap-2 mt-3">
                                <input type="text" value={adminNewMsg} onChange={(e) => setAdminNewMsg(e.target.value)} placeholder="Responder ao cliente..." className="flex-1 bg-stone-950 border border-white/10 px-3 py-2 rounded text-xs text-white" />
                                <button type="submit" className="bg-brand-red text-white font-mono text-xs px-4 rounded font-bold">Enviar</button>
                              </form>
                            </>
                          ) : (
                            <div className="my-auto text-center text-zinc-600 font-mono text-xs">Selecione um cliente ao lado para iniciar o atendimento.</div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ADMIN: AUDIT LOGS & WEB VITALS TELEMETRY */}
                    {activeTab === "admin-logs" && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between border-b border-white/10 pb-3">
                          <h5 className="font-display font-bold text-xs uppercase tracking-widest text-red-400 flex items-center gap-2">
                            <ShieldAlert size={16} /> Logs de Segurança, Auditoria e Web Vitals
                          </h5>
                          <button
                            onClick={triggerManualBackup}
                            disabled={backupLoading}
                            className="bg-stone-900 border border-white/10 hover:border-emerald-500/30 text-emerald-400 font-mono text-[10px] uppercase px-3 py-1.5 rounded flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Download size={13} /> {backupLoading ? "Exportando..." : "Exportar Backup JSON"}
                          </button>
                        </div>

                        {/* BACKUP FILES SNAPSHOTS */}
                        <div className="bg-stone-900 border border-white/10 p-4 rounded space-y-3">
                          <div className="flex justify-between items-center">
                            <h6 className="font-mono text-[10px] text-zinc-400 uppercase font-bold flex items-center gap-1.5">
                              <Download size={12} className="text-emerald-400" /> Snapshots de Backup no Servidor ({backupFiles.length})
                            </h6>
                            <button onClick={fetchBackupList} className="text-[10px] font-mono text-zinc-400 hover:text-white underline">Atualizar Lista</button>
                          </div>
                          {backupFiles.length === 0 ? (
                            <p className="text-[11px] font-mono text-zinc-500 italic">Nenhum snapshot de backup gerado até o momento.</p>
                          ) : (
                            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                              {backupFiles.map((f, i) => (
                                <div key={f.filename || i} className="bg-stone-950 p-2 rounded border border-white/5 flex items-center justify-between text-xs font-mono">
                                  <div>
                                    <span className="text-zinc-200 font-bold block">{f.filename}</span>
                                    <span className="text-[9px] text-zinc-500">{f.sizeKb} • {new Date(f.createdAt).toLocaleString("pt-BR")}</span>
                                  </div>
                                  <a
                                    href={`/api/admin/download-backup/${encodeURIComponent(f.filename)}`}
                                    download
                                    className="bg-stone-800 hover:bg-stone-700 text-emerald-400 px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 transition-colors"
                                  >
                                    <Download size={11} /> Baixar
                                  </a>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex bg-stone-900 p-1 rounded border border-white/5 text-[10px] font-mono uppercase">
                          {(["security", "activity", "behavior", "vitals"] as const).map((st) => (
                            <button
                              key={st}
                              onClick={() => setAdminLogsSubTab(st)}
                              className={cn(
                                "flex-1 py-1.5 rounded text-center font-bold transition-all cursor-pointer",
                                adminLogsSubTab === st ? "bg-brand-red text-white" : "text-zinc-400 hover:text-white"
                              )}
                            >
                              {st === "security" ? "Segurança" : st === "activity" ? "Atividades" : st === "behavior" ? "Cliques" : "Web Vitals"}
                            </button>
                          ))}
                        </div>

                        <div className="bg-stone-900 border border-white/10 p-4 rounded max-h-96 overflow-y-auto space-y-2">
                          {adminLogsSubTab === "security" && securityLogs.map((log, idx) => (
                            <div key={log.id || idx} className="bg-stone-950 p-2.5 rounded border border-white/5 text-xs font-mono flex justify-between items-start">
                              <div>
                                <strong className="text-red-400 uppercase font-bold block">{log.eventType} [{log.severity}]</strong>
                                <p className="text-zinc-300 mt-0.5">{log.details}</p>
                              </div>
                              <span className="text-[9px] text-zinc-500">{new Date(log.timestamp).toLocaleTimeString("pt-BR")}</span>
                            </div>
                          ))}

                          {adminLogsSubTab === "activity" && activityLogs.map((log, idx) => (
                            <div key={log.id || idx} className="bg-stone-950 p-2.5 rounded border border-white/5 text-xs font-mono flex justify-between items-start">
                              <div>
                                <strong className="text-emerald-400 uppercase font-bold block">{log.actionType}</strong>
                                <p className="text-zinc-300 mt-0.5">{log.details}</p>
                              </div>
                              <span className="text-[9px] text-zinc-500">{new Date(log.timestamp).toLocaleTimeString("pt-BR")}</span>
                            </div>
                          ))}

                          {adminLogsSubTab === "vitals" && vitalsLogs.map((log, idx) => (
                            <div key={log.id || idx} className="bg-stone-950 p-2.5 rounded border border-white/5 text-xs font-mono flex justify-between items-center">
                              <div>
                                <span className="text-white font-bold">{log.metricName}: </span>
                                <strong className="text-emerald-400">{log.value}{log.unit}</strong>
                              </div>
                              <span className="text-[9px] text-zinc-500">{new Date(log.timestamp).toLocaleTimeString("pt-BR")}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  </div>
                </div>
              )}
            </div>

            {/* Native iOS-Style Bottom Tab Bar for Admin Mobile/iPhone App */}
            {user && role === "admin" && (
              <nav
                aria-label="Barra Inferior App Admin"
                className="lg:hidden shrink-0 bg-stone-950/95 backdrop-blur-lg border-t border-white/10 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1 z-30"
              >
                {[
                  { id: "admin-bookings", label: "Agenda", icon: Calendar },
                  { id: "admin-chat", label: "Chat", icon: MessageSquare },
                  { id: "admin-analytics", label: "Métricas", icon: BarChart2 },
                  { id: "admin-coupons", label: "Promoções", icon: Sparkles },
                  { id: "admin-users", label: "Clientes", icon: Users },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active =
                    (tab.id === "admin-bookings" && activeTab === "admin-bookings" && bookingsSubTab === "bookings") ||
                    (tab.id === "admin-analytics" &&
                      (activeTab === "admin-analytics" || (activeTab === "admin-bookings" && bookingsSubTab === "analytics"))) ||
                    activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(tab.id);
                        if (tab.id === "admin-bookings") setBookingsSubTab("bookings");
                        if (tab.id === "admin-analytics") setBookingsSubTab("analytics");
                      }}
                      className={cn(
                        "flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg text-[10px] font-medium transition-colors cursor-pointer",
                        active ? "text-brand-red bg-brand-red/10" : "text-zinc-400 hover:text-white"
                      )}
                    >
                      <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </nav>
            )}
          </motion.div>

          {/* Rental Contract Modal with high z-index overlay */}
          {isContractOpen && contractBooking && (
            <RentalContractModal
              isOpen={isContractOpen}
              booking={contractBooking}
              onClose={() => {
                setIsContractOpen(false);
                setContractBooking(null);
              }}
            />
          )}

          {/* InfinitePay Payment Modal for Tag @daluz_jef */}
          {bookingToPay && (
            <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-50 flex items-center justify-center p-4">
              <div className="bg-stone-900 border border-brand-red/40 rounded-lg max-w-lg w-full p-6 space-y-5 relative shadow-2xl animate-fade-in text-sans">
                <button 
                  onClick={() => setBookingToPay(null)} 
                  className="absolute top-4 right-4 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>

                <div className="border-b border-white/10 pb-3">
                  <span className="font-mono text-[10px] bg-brand-red/20 text-brand-red border border-brand-red/30 px-2.5 py-0.5 rounded font-bold uppercase tracking-wider inline-block mb-1.5">
                    Pagamento de Sinal • Tag @daluz_jef
                  </span>
                  <h3 className="font-display font-bold text-lg text-white">
                    Pagar Sinal da Reserva #{bookingToPay.id}
                  </h3>
                  <p className="text-zinc-400 text-xs mt-0.5 font-mono">
                    {bookingToPay.spaceName} • {bookingToPay.date} ({bookingToPay.timeSlot})
                  </p>
                </div>

                <div className="bg-stone-950 p-4 rounded border border-white/5 space-y-2.5 text-xs font-sans">
                  <div className="flex justify-between items-center text-zinc-300 border-b border-white/5 pb-2">
                    <span className="font-bold">Valor do Sinal de Garantia:</span>
                    <strong className="text-emerald-400 text-base font-mono">R$ 100,00</strong>
                  </div>
                  <div className="flex justify-between items-center text-zinc-400 text-[11px]">
                    <span>Cliente:</span>
                    <span className="font-mono text-zinc-200">{bookingToPay.clientName}</span>
                  </div>
                  <div className="flex justify-between items-center text-zinc-400 text-[11px]">
                    <span>E-mail:</span>
                    <span className="font-mono text-zinc-200">{bookingToPay.clientEmail}</span>
                  </div>
                  <div className="flex justify-between items-center text-zinc-400 text-[11px]">
                    <span>Estabelecimento InfinitePay:</span>
                    <span className="font-mono text-amber-400 font-bold">@daluz_jef</span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <a
                    href="https://checkout.infinitepay.io/daluz_jef/mHOzh5edeU"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-widest py-3.5 rounded font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg active:scale-95"
                  >
                    <CreditCard size={16} />
                    Abrir Checkout PIX/Cartão (@daluz_jef)
                  </a>

                  {role === "admin" ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
                          await updateDoc(doc(db, "bookings", bookingToPay.id), {
                            depositPaid: true,
                            status: "Reservada",
                            paymentMethod: "infinitepay",
                            depositPaidAt: new Date().toISOString()
                          });

                          await fetch("/api/send-booking-email", {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
                            },
                            body: JSON.stringify({
                              ...bookingToPay,
                              depositPaid: true,
                              depositPaidAt: new Date().toISOString()
                            })
                          });

                          alert("✅ Sinal confirmado pelo administrador! E-mail de confirmação enviado.");
                          setBookingToPay(null);
                          if (onPaymentSuccess) onPaymentSuccess();
                        } catch (err: any) {
                          alert("Erro ao atualizar pagamento: " + err.message);
                        }
                      }}
                      className="w-full bg-stone-800 hover:bg-stone-700 border border-emerald-500/30 text-emerald-300 font-mono text-xs uppercase tracking-widest py-3 rounded font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 size={16} />
                      [Admin] Confirmar Pagamento Manualmente
                    </button>
                  ) : (
                    <div className="p-3 rounded bg-emerald-950/30 border border-emerald-500/20 text-[11px] text-emerald-300 text-center">
                      Após concluir o pagamento no InfinitePay, a confirmação é processada automaticamente pelo sistema. Em caso de dúvida, envie o comprovante no WhatsApp (11) 96195-9349.
                    </div>
                  )}
                </div>

                <p className="text-[10px] text-zinc-500 font-mono text-center">
                  Link oficial do estabelecimento InfinitePay @daluz_jef com notificação automática via Webhook (/api/infinitepay/webhook).
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </AnimatePresence>
  );
}
