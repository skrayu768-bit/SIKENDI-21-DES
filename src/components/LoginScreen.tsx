import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  FileText,
  Info,
  KeyRound,
  Lock,
  Mail,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../context/AppStore';
import type { UserRole } from '../types/qr';
import { unlockNotifAudio } from '../utils/notificationSound';
import { sendFirebasePasswordReset } from '../firebase';

interface RoleOption {
  role: UserRole;
  label: string;
  description: string;
  placeholderEmail: string;
}

const ROLE_OPTIONS: RoleOption[] = [
  {
    role: 'admin_qr',
    label: 'Admin QR',
    description: 'Review regulasi, penetapan nomor & rilis',
    placeholderEmail: 'admin.qr@mayapadahospital.com',
  },
  {
    role: 'kanit',
    label: 'Kanit',
    description: 'Penyusunan & revisi dokumen regulasi unit ke Kadep',
    placeholderEmail: 'kanit.igd@mayapadahospital.com',
  },
  {
    role: 'kadep',
    label: 'Kadep',
    description: 'Review dokumen Kanit, setujui ke Kadiv, atau input ke Kadiv',
    placeholderEmail: 'kadept.keperawatan@mayapadahospital.com',
  },
  {
    role: 'kadiv',
    label: 'Kadiv',
    description: 'Review dokumen Kadep, teruskan ke QR, atau input ke QR',
    placeholderEmail: 'kadiv.penunjang@mayapadahospital.com',
  },
  {
    role: 'direktur',
    label: 'Direktur',
    description: 'Monitoring dokumen aktif lintas unit & input ke QR',
    placeholderEmail: 'direktur@mayapadahospital.com',
  },
];

export const LoginScreen: React.FC = () => {
  const { loginWithCredentials, loginWithGoogle } = useAppStore();
  const [selectedRole, setSelectedRole] = useState<UserRole>('admin_qr');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [isGoogleSigningIn, setIsGoogleSigningIn] = useState(false);

  const activeRoleMeta =
    ROLE_OPTIONS.find((r) => r.role === selectedRole) ?? ROLE_OPTIONS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isGoogleSigningIn) return;
    setErrorMsg('');
    setInfoMsg('');
    if (!email.trim() || !password.trim()) {
      setErrorMsg('Mohon masukkan email karyawan dan kata sandi resmi Anda.');
      return;
    }
    void unlockNotifAudio(false);
    setIsSubmitting(true);
    try {
      const res = await loginWithCredentials(email.trim(), password);
      if (!res.ok && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    if (isResettingPassword) return;
    setErrorMsg('');
    setInfoMsg('');
    if (!email.trim() || !email.includes('@')) {
      setErrorMsg('Masukkan email akun terlebih dahulu untuk menerima tautan reset kata sandi Firebase.');
      return;
    }
    setIsResettingPassword(true);
    try {
      const res = await sendFirebasePasswordReset(email.trim());
      if (!res.ok) {
        setErrorMsg(res.error || 'Gagal mengirim tautan reset kata sandi.');
      } else {
        setInfoMsg(
          `Tautan reset kata sandi Firebase Authentication telah dikirim ke ${email.trim().toLowerCase()}. Periksa kotak masuk atau folder spam Anda.`
        );
      }
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (isSubmitting || isGoogleSigningIn) return;
    setErrorMsg('');
    void unlockNotifAudio(false);
    setIsGoogleSigningIn(true);
    try {
      const res = await loginWithGoogle();
      if (!res.ok && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      setIsGoogleSigningIn(false);
    }
  };

  const featureCards = (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5 max-w-[520px]">
      {/* Peach/Orange Feature Card */}
      <div className="rounded-2xl bg-[linear-gradient(155deg,#FFFDF9_0%,#FFF4E5_65%,#FCEAD2_100%)] border border-[#F2DCBF] p-3.5 sm:p-4 lg:min-h-[138px] shadow-[0_8px_22px_rgba(180,120,60,0.08)] flex flex-col justify-between">
        <div className="w-8 h-8 rounded-lg bg-[#FCE7CE] border border-[#F2CFA6] flex items-center justify-center text-[#B45309]">
          <FileText className="w-4 h-4" />
        </div>
        <div className="mt-2.5">
          <h2 className="text-[13px] sm:text-[13.5px] font-bold text-[#14253D] leading-snug">
            Persetujuan Berjenjang
          </h2>
          <p className="mt-1 text-[12px] text-[#475569] leading-[1.45]">
            Proses bertahap dari KANIT, KADEP, KADIV, hingga Review QR.
          </p>
        </div>
      </div>

      {/* Soft Blue Feature Card */}
      <div className="rounded-2xl bg-[linear-gradient(155deg,#FAFDFF_0%,#EDF6FF_65%,#DFEEFE_100%)] border border-[#C7DFF5] p-3.5 sm:p-4 lg:min-h-[138px] shadow-[0_8px_22px_rgba(18,85,156,0.08)] flex flex-col justify-between">
        <div className="w-8 h-8 rounded-lg bg-[#DCEEFF] border border-[#BBD9F8] flex items-center justify-center text-[#0369A1]">
          <KeyRound className="w-4 h-4" />
        </div>
        <div className="mt-2.5">
          <h2 className="text-[13px] sm:text-[13.5px] font-bold text-[#14253D] leading-snug">
            Kontrol Akses &amp; Audit Trail
          </h2>
          <p className="mt-1 text-[12px] text-[#475569] leading-[1.45]">
            Keamanan berbasis peran dengan rekam jejak aktivitas.
          </p>
        </div>
      </div>
    </div>
  );

  const brandFooter = (
    <div className="flex flex-col items-center lg:items-start gap-2 text-center lg:text-left">
      <p className="text-[12px] font-medium text-[#334155]">
        Mayapada Hospital Kuningan -{' '}
        <span className="font-semibold text-[#007D8C]">Experience Better Care</span>
      </p>
      <span className="inline-flex items-center rounded-full bg-[#E8F4F5] border border-[#B5D6DA] px-3 py-0.5 text-[11px] font-medium text-[#1D5C6B]">
        SiKENDI : Document Control
      </span>
    </div>
  );

  return (
    <div className="min-h-dvh bg-[linear-gradient(135deg,#FFFFFF_0%,#F4FAFB_55%,#E9F5F6_100%)] relative overflow-x-clip flex flex-col justify-center">
      <div className="relative z-10 w-full lg:min-h-dvh grid grid-cols-1 lg:grid-cols-2 items-stretch">
        {/* Left Panel (Branding) — Compact header on mobile/tablet, full 50% column on desktop */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="relative overflow-hidden border-b border-slate-200/70 lg:border-b-0 lg:border-r lg:border-slate-200/80 bg-[linear-gradient(160deg,#FFFFFF_0%,#F7FCFC_60%,#EBF6F7_100%)] px-4 pt-5 pb-5 sm:px-8 sm:pt-7 sm:pb-6 lg:px-8 xl:px-[clamp(36px,4.8vw,72px)] lg:py-[clamp(22px,3.6vh,40px)] flex flex-col justify-between"
        >
          {/* Top-Left Subtle Parallel Wave Lines */}
          <svg
            aria-hidden="true"
            viewBox="0 0 640 220"
            className="pointer-events-none select-none absolute top-0 left-0 z-0 w-[92%] max-w-[620px] h-32 sm:h-44 opacity-45 sm:opacity-50"
            fill="none"
          >
            <path d="M0 40 C160 120, 340 165, 640 95" stroke="#BFE2E5" strokeWidth="1" />
            <path d="M0 54 C165 132, 345 176, 640 108" stroke="#BFE2E5" strokeWidth="1" />
            <path d="M0 68 C170 144, 350 187, 640 121" stroke="#BFE2E5" strokeWidth="1" />
            <path d="M0 82 C175 156, 355 198, 640 134" stroke="#BFE2E5" strokeWidth="1" />
            <path d="M0 96 C180 168, 360 209, 640 147" stroke="#CBE7E9" strokeWidth="1" />
            <path d="M0 110 C185 180, 365 220, 640 160" stroke="#D5ECEE" strokeWidth="1" />
          </svg>

          {/* Top-Right Pale Teal Medical Cross Accents */}
          <svg
            aria-hidden="true"
            viewBox="0 0 260 260"
            className="pointer-events-none select-none absolute top-4 sm:top-10 lg:top-14 right-1 sm:right-6 lg:right-8 z-0 w-32 sm:w-44 lg:w-56 h-32 sm:h-44 lg:h-56 opacity-60 sm:opacity-75"
            fill="none"
          >
            {/* Large outlined medical cross */}
            <path
              d="M126 62h24v28h28v24h-28v28h-24v-28H98V90h28V62Z"
              fill="#E3F2F3"
              fillOpacity="0.6"
              stroke="#B2D9DC"
              strokeWidth="1.5"
            />
            {/* Solid pale teal medical cross (top right) */}
            <path
              d="M214 38h16v20h20v16h-20v20h-16V74h-20V58h20V38Z"
              fill="#B9DFE2"
              fillOpacity="0.65"
            />
            {/* Solid medium pale teal cross (lower left of cluster) */}
            <path
              d="M96 154h14v18h18v14h-18v18H96v-18H78v-14h18v-18Z"
              fill="#9CCFD4"
              fillOpacity="0.55"
            />
            {/* Small outlined cross */}
            <path
              d="M44 128h8v10h10v8H52v10h-8v-10H34v-8h10v-10Z"
              stroke="#B7DCDF"
              strokeWidth="1.2"
            />
            {/* Small solid cross */}
            <path
              d="M196 118h9v11h11v9h-11v11h-9v-11h-11v-9h11v-11Z"
              fill="#C7E6E8"
              fillOpacity="0.7"
            />
          </svg>

          {/* Top Logo */}
          <div className="relative z-10 inline-flex items-center gap-2.5 sm:gap-3 self-start">
            <img
              src="/assets/mayapada-emblem.png"
              alt="Mayapada Hospital"
              referrerPolicy="no-referrer"
              className="h-[40px] sm:h-[46px] lg:h-[52px] w-auto object-contain select-none"
            />
            <div className="leading-none">
              <p className="text-[16px] sm:text-[18px] lg:text-[20px] font-extrabold tracking-tight text-[#0A4E8C]">
                mayapada
              </p>
              <p className="text-[16px] sm:text-[18px] lg:text-[20px] font-extrabold tracking-tight text-[#0A4E8C] -mt-1">
                hospital
              </p>
              <p className="text-[9.5px] sm:text-[10px] lg:text-[10.5px] font-semibold italic text-[#00897B] mt-0.5">
                Experience Better Care
              </p>
            </div>
          </div>

          {/* Center Hero Copy & Desktop Feature Cards */}
          <div className="relative z-10 mt-4 mb-0 lg:my-auto lg:py-2 max-w-[540px] mx-auto lg:mx-0 text-center lg:text-left">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FFF6E8] to-[#FCEFD9] border border-[#F1D5B1] px-3 sm:px-3.5 py-1 text-[11px] sm:text-[11.5px] font-semibold text-[#9A5B25] shadow-[0_2px_8px_rgba(180,120,50,0.08)] max-w-full">
              <Sparkles className="w-3.5 h-3.5 text-[#D9822B] shrink-0" />
              <span className="truncate">SiKENDI — Mayapada Hospital Kuningan (MHKN)</span>
            </div>

            <h1 className="mt-3 sm:mt-4 lg:mt-[clamp(14px,2.2vh,22px)] text-[22px] sm:text-[30px] md:text-[34px] lg:text-[clamp(28px,2.75vw,40px)] font-extrabold tracking-tight text-[#14253D] leading-[1.16] text-balance">
              <span className="text-[#12559C]">SiKENDI</span> — Sistem Kendali
              <br className="hidden sm:inline" /> Dokumen Terintegrasi
            </h1>

            <p className="mt-2 sm:mt-3 lg:mt-[clamp(10px,1.8vh,16px)] text-[12.5px] sm:text-sm lg:text-[clamp(13.5px,1.1vw,16px)] text-[#475569] leading-[1.5] max-w-[520px] mx-auto lg:mx-0">
              Pusat kendali regulasi resmi Mayapada Hospital Kuningan untuk
              penyusunan, persetujuan, dan pengendalian dokumen terintegrasi.
            </p>

            {/* Desktop-only Feature Cards inside Left Column */}
            <div className="hidden lg:block mt-[clamp(18px,3vh,28px)]">
              {featureCards}
            </div>
          </div>

          {/* Desktop-only Bottom-Left Footer */}
          <div className="hidden lg:flex relative z-10 pt-2">
            {brandFooter}
          </div>
        </motion.div>

        {/* Right Panel (Hospital Illustration Backdrop + Centered White Login Card) */}
        <div className="relative overflow-hidden bg-[linear-gradient(145deg,#F6FBFB_0%,#ECF7F7_55%,#E3F2F3_100%)] flex flex-col items-center justify-center px-4 py-6 sm:px-8 sm:py-8 lg:px-6 xl:px-8 lg:py-4">
          {/* Pale Hospital Architecture, Hexagon Plus, ECG & Floorplan Backdrop */}
          <svg
            aria-hidden="true"
            viewBox="0 0 800 800"
            preserveAspectRatio="xMidYMid slice"
            className="pointer-events-none select-none absolute inset-0 z-0 w-full h-full opacity-25 sm:opacity-45 lg:opacity-55"
            fill="none"
          >
            {/* Subtle architectural grid / floorplan lines at bottom */}
            <path
              d="M20 715 H780 M40 745 H740 M90 660 V770 M155 690 V770 M660 650 V770 M715 620 V770"
              stroke="#BBDCE0"
              strokeWidth="1"
            />
            {/* Thin ECG heartbeat line across lower middle */}
            <path
              d="M0 535 H108 L122 505 L136 560 L150 482 L164 552 L176 535 H800"
              stroke="#A5D2D6"
              strokeWidth="1.5"
            />
            {/* Left hexagon with plus sign */}
            <g transform="translate(36, 405)">
              <polygon
                points="44,4 82,26 82,70 44,92 6,70 6,26"
                fill="#FFFFFF"
                fillOpacity="0.55"
                stroke="#B2D8DC"
                strokeWidth="2"
              />
              <path d="M38 28h12v14h14v12H50v14H38V54H24V42h14V28Z" fill="#77BFC4" fillOpacity="0.55" />
            </g>
            {/* Left lower hospital outline silhouettes */}
            <g opacity="0.45">
              <rect x="48" y="555" width="90" height="190" rx="4" fill="#D5ECEE" stroke="#B6DADF" />
              <rect x="64" y="575" width="16" height="22" fill="#EDF7F8" />
              <rect x="92" y="575" width="16" height="22" fill="#EDF7F8" />
              <rect x="64" y="610" width="16" height="22" fill="#EDF7F8" />
              <rect x="92" y="610" width="16" height="22" fill="#EDF7F8" />
              <rect x="64" y="645" width="16" height="22" fill="#EDF7F8" />
              <rect x="92" y="645" width="16" height="22" fill="#EDF7F8" />
            </g>
            {/* Right hospital wing building with green medical cross */}
            <g>
              <rect x="618" y="340" width="170" height="410" rx="6" fill="#DCEFEF" stroke="#B2D8DC" strokeWidth="1.5" />
              <rect x="652" y="292" width="102" height="54" rx="4" fill="#E7F4F4" stroke="#B2D8DC" strokeWidth="1.5" />
              {/* Green cross badge on right hospital roof */}
              <path d="M726 320h10v12h12v10h-12v12h-10v-12h-12v-10h12v-12Z" fill="#34A853" fillOpacity="0.65" />
              {/* Windows grid */}
              <rect x="638" y="372" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="674" y="372" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="710" y="372" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="746" y="372" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="638" y="420" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="674" y="420" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="710" y="420" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="746" y="420" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="638" y="468" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="674" y="468" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="710" y="468" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="746" y="468" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="638" y="516" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="674" y="516" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="710" y="516" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
              <rect x="746" y="516" width="22" height="28" rx="2" fill="#F2FAFA" stroke="#C5E2E5" />
            </g>
          </svg>

          {/* Centered White Login Card (~480px wide desktop, ~520px tablet, full-width phone) */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 overflow-hidden w-full max-w-[480px] md:max-w-[520px] lg:max-w-[480px] rounded-[20px] sm:rounded-[24px] bg-white border border-slate-200/80 shadow-[0_20px_50px_rgba(15,55,90,0.09)] p-5 sm:px-7 sm:py-[clamp(20px,3vh,28px)] flex flex-col justify-between before:content-[''] before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-gradient-to-r before:from-[#0B5B82] before:via-[#00898B] before:to-[#00A896]"
          >
            <div>
              <div className="text-center">
                <h2 className="text-[22px] sm:text-[24px] lg:text-[26px] font-extrabold text-[#111827] tracking-tight leading-tight">
                  Masuk ke SiKENDI
                </h2>
                <p className="mt-1.5 text-[12.5px] sm:text-[13px] lg:text-[13.5px] text-slate-600 leading-[1.45] max-w-[385px] mx-auto">
                  Masuk menggunakan email dan kata sandi resmi MHKN. Jabatan dan
                  dashboard diarahkan otomatis sesuai hak akses.
                </p>
              </div>

              {/* 5 Role Chips: wraps smoothly on phone without orphan rows, single row on tablet/desktop */}
              <div
                role="tablist"
                aria-label="Pilih Peran Login"
                className="mt-4 lg:mt-[clamp(12px,2vh,18px)] flex flex-wrap items-center justify-center sm:justify-between gap-1.5 lg:flex-nowrap"
              >
                {ROLE_OPTIONS.map((item) => {
                  const isSelected = selectedRole === item.role;
                  return (
                    <button
                      key={item.role}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => {
                        setSelectedRole(item.role);
                        setErrorMsg('');
                      }}
                      className={`inline-flex items-center justify-center gap-1 rounded-full h-9 sm:h-8 min-h-[36px] sm:min-h-0 px-3 lg:px-2 xl:px-3 text-[12px] lg:text-[11px] xl:text-[12px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-gradient-to-r from-[#007489] to-[#009490] text-white shadow-[0_4px_12px_rgba(0,124,137,0.28)]'
                          : 'bg-white border border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Selected Role Info Box — wraps cleanly on phone, single-line on tablet/desktop */}
              <div
                title={`${activeRoleMeta.label} — ${activeRoleMeta.description}`}
                className="mt-3.5 rounded-xl border border-[#D4E6F5] bg-[#F0F7FC] px-3.5 min-h-[44px] py-2 flex items-start sm:items-center gap-2"
              >
                <Info className="w-4 h-4 text-[#0B5B82] shrink-0 mt-0.5 sm:mt-0" />
                <p className="text-[11.5px] leading-snug sm:leading-tight text-slate-600 sm:truncate">
                  <span className="font-bold text-[#111827]">
                    Peran Terpilih: {activeRoleMeta.label}
                  </span>{' '}
                  ({activeRoleMeta.description})
                </p>
              </div>

              {/* Credential Form */}
              <form onSubmit={handleSubmit} className="mt-3.5 space-y-3.5">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-[13px] font-semibold text-[#1E293B]"
                  >
                    Email Karyawan MHKN
                  </label>
                  <div className="mt-1 relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={activeRoleMeta.placeholderEmail}
                      className="w-full h-11 sm:h-10 rounded-lg border border-slate-200 bg-[#F8FAFC] pl-10 pr-4 text-[16px] sm:text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-[#007C89] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007C89]/20 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="login-password"
                      className="block text-[13px] font-semibold text-[#1E293B]"
                    >
                      Kata Sandi
                    </label>
                    <button
                      type="button"
                      disabled={isResettingPassword}
                      onClick={handleForgotPassword}
                      className="text-[12px] font-semibold text-[#007C89] hover:underline disabled:opacity-60 py-0.5"
                    >
                      {isResettingPassword ? 'Mengirim tautan...' : 'Lupa kata sandi?'}
                    </button>
                  </div>
                  <div className="mt-1 relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full h-11 sm:h-10 rounded-lg border border-slate-200 bg-[#F8FAFC] pl-10 pr-11 text-[16px] sm:text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-[#007C89] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007C89]/20 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      title={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 hover:text-[#007C89] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007C89]/40 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-700"
                  >
                    {errorMsg}
                  </div>
                )}

                {infoMsg && (
                  <div
                    role="status"
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] font-medium text-emerald-800"
                  >
                    {infoMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || isGoogleSigningIn}
                  className="btn-shimmer w-full h-11 sm:h-[42px] inline-flex items-center justify-center gap-2 rounded-[10px] bg-gradient-to-r from-[#02779E] via-[#00948C] to-[#00A88F] hover:from-[#026486] hover:to-[#008F7A] disabled:opacity-70 px-5 text-[13.5px] font-semibold text-white shadow-[0_6px_18px_rgba(0,136,138,0.26)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00898B] focus-visible:ring-offset-2 transition-all whitespace-nowrap"
                >
                  <span>
                    {isSubmitting ? 'Memverifikasi akun Firebase...' : 'Masuk ke SiKENDI'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="mx-3 shrink-0 text-[12px] font-medium text-slate-500">
                    atau masuk dengan
                  </span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <button
                  type="button"
                  disabled={isSubmitting || isGoogleSigningIn}
                  onClick={handleGoogleLogin}
                  className="w-full h-10 sm:h-[38px] inline-flex items-center justify-center gap-2.5 rounded-[10px] border border-slate-300/90 bg-white hover:bg-slate-50 hover:border-slate-400 disabled:opacity-70 px-5 text-[13px] font-semibold text-slate-800 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007C89] transition-all"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45c-.28 1.48-1.12 2.74-2.38 3.58v2.98h3.85c2.25-2.07 3.57-5.12 3.57-8.59z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.85-2.98c-1.07.72-2.44 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.28v3.08C3.25 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.25 14.29A7.18 7.18 0 0 1 4.87 12c0-.79.14-1.56.38-2.29V6.63H1.28A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.28 5.37l3.97-3.08z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.7 1.28 6.63l3.97 3.08c.95-2.85 3.61-4.96 6.75-4.96z"
                    />
                  </svg>
                  <span>
                    {isGoogleSigningIn ? 'Menghubungkan Akun Google...' : 'Masuk dengan Google Workspace'}
                  </span>
                </button>
              </form>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-200/80 text-center">
              <p className="text-[10.5px] text-slate-500 leading-[1.45]">
                Akses sistem diverifikasi langsung terhadap akun resmi yang terdaftar oleh
                Departemen Quality &amp; Risk (QR). Hubungi{' '}
                <span className="font-semibold text-slate-700">Admin QR MHKN</span> apabila
                membutuhkan pembuatan akun, pembaruan jabatan (KANIT / KADEP / KADIV / DIREKTUR),
                atau reset kata sandi.
              </p>
            </div>
          </motion.div>

          {/* Mobile & Tablet Feature Cards + Footer below Login Card */}
          <div className="lg:hidden relative z-10 w-full max-w-[480px] md:max-w-[520px] mt-6 space-y-5 pb-[env(safe-area-inset-bottom)]">
            {featureCards}
            {brandFooter}
          </div>
        </div>
      </div>
    </div>
  );
};
