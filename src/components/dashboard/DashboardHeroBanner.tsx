import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import type { HeroGlassPill } from '../PageHeroBanner';
import { getWibParts } from '../../utils/wibTime';

type WibDayPeriod = 'pagi' | 'siang' | 'sore' | 'malam';

interface PeriodConfig {
  period: WibDayPeriod;
  greeting: string;
  tagline: string;
  ariaLabel: string;
  overlayClassName: string;
}

export const WIB_GREETING_TAGLINES: Record<WibDayPeriod, string> = {
  pagi: 'Semoga hari ini berjalan lancar dan penuh semangat',
  siang: 'Tetap semangat, jangan lupa istirahat sejenak',
  sore: 'Terima kasih atas kerja keras Anda hari ini',
  malam: 'Selamat beristirahat, terima kasih atas dedikasi Anda',
};

function getWibPeriodConfig(serverNow: Date): PeriodConfig {
  const { hour } = getWibParts(serverNow);

  if (hour >= 4 && hour <= 10) {
    return {
      period: 'pagi',
      greeting: 'Selamat pagi',
      tagline: WIB_GREETING_TAGLINES.pagi,
      ariaLabel: 'Ilustrasi matahari pagi dengan awan lembut',
      overlayClassName:
        'bg-[radial-gradient(circle_at_8%_48%,rgba(254,240,138,0.14)_0%,rgba(255,255,255,0.03)_36%,transparent_66%)]',
    };
  }

  if (hour >= 11 && hour <= 14) {
    return {
      period: 'siang',
      greeting: 'Selamat siang',
      tagline: WIB_GREETING_TAGLINES.siang,
      ariaLabel: 'Ilustrasi matahari cerah di siang hari',
      overlayClassName:
        'bg-[radial-gradient(circle_at_10%_46%,rgba(224,242,254,0.14)_0%,rgba(186,230,253,0.04)_38%,transparent_66%)]',
    };
  }

  if (hour >= 15 && hour <= 17) {
    return {
      period: 'sore',
      greeting: 'Selamat sore',
      tagline: WIB_GREETING_TAGLINES.sore,
      ariaLabel: 'Ilustrasi matahari terbenam di sore hari',
      overlayClassName:
        'bg-[linear-gradient(120deg,rgba(251,146,60,0.18)_0%,rgba(234,88,12,0.08)_38%,transparent_64%)]',
    };
  }

  return {
    period: 'malam',
    greeting: 'Selamat malam',
    tagline: WIB_GREETING_TAGLINES.malam,
    ariaLabel: 'Ilustrasi bulan sabit dan bintang di malam hari',
    overlayClassName:
      'bg-[linear-gradient(120deg,rgba(15,23,42,0.34)_0%,rgba(30,41,59,0.20)_48%,rgba(15,23,42,0.10)_100%)]',
  };
}

const CelestialIllustration: React.FC<{ period: WibDayPeriod; ariaLabel: string }> = ({
  period,
  ariaLabel,
}) => {
  if (period === 'pagi') {
    return (
      <svg
        viewBox="0 0 120 104"
        role="img"
        aria-label={ariaLabel}
        className="w-[56px] h-[48px] sm:w-[64px] sm:h-[54px] -ml-1 shrink-0 drop-shadow-[0_4px_14px_rgba(254,240,138,0.38)]"
      >
        <defs>
          <radialGradient id="mhknSunriseCore" cx="42%" cy="38%" r="58%">
            <stop offset="0%" stopColor="#FFFBEB" />
            <stop offset="45%" stopColor="#FDE047" />
            <stop offset="85%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#EA580C" />
          </radialGradient>
          <radialGradient id="mhknSunriseHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.6" />
            <stop offset="55%" stopColor="#FDE047" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#FEF08A" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mhknCloudSoft" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#E0F2FE" stopOpacity="0.82" />
          </linearGradient>
        </defs>
        <circle cx="62" cy="46" r="42" fill="url(#mhknSunriseHalo)" />
        <g className="animate-hero-sun-float">
          <g stroke="#FEF08A" strokeWidth="2.6" strokeLinecap="round" opacity="0.92">
            <line x1="62" y1="7" x2="62" y2="16" />
            <line x1="36" y1="17" x2="42.5" y2="23.5" />
            <line x1="88" y1="17" x2="81.5" y2="23.5" />
            <line x1="25" y1="43" x2="34" y2="43" />
            <line x1="99" y1="43" x2="90" y2="43" />
            <line x1="88" y1="68" x2="82" y2="62" />
          </g>
          <circle cx="62" cy="43" r="22" fill="url(#mhknSunriseCore)" />
          <ellipse
            cx="55"
            cy="36"
            rx="7"
            ry="4.5"
            fill="#FFFFFF"
            fillOpacity="0.35"
            transform="rotate(-24 55 36)"
          />
        </g>
        <g className="animate-hero-cloud-drift">
          <path
            d="M16 84h50a11.5 11.5 0 0 0 1.4-22.9A16.5 16.5 0 0 0 36 58.2 13 13 0 0 0 16 84Z"
            fill="url(#mhknCloudSoft)"
          />
          <path
            d="M72 82h28a7 7 0 0 0 .7-14 10.5 10.5 0 0 0-19.6-1.8A8.2 8.2 0 0 0 72 82Z"
            fill="#FFFFFF"
            fillOpacity="0.72"
          />
        </g>
      </svg>
    );
  }

  if (period === 'siang') {
    return (
      <svg
        viewBox="0 0 120 104"
        role="img"
        aria-label={ariaLabel}
        className="w-[56px] h-[48px] sm:w-[64px] sm:h-[54px] -ml-1 shrink-0 drop-shadow-[0_4px_14px_rgba(253,224,71,0.38)]"
      >
        <defs>
          <radialGradient id="mhknNoonCore" cx="42%" cy="38%" r="60%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="40%" stopColor="#FEF08A" />
            <stop offset="85%" stopColor="#FACC15" />
            <stop offset="100%" stopColor="#F59E0B" />
          </radialGradient>
          <radialGradient id="mhknNoonHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FEF9C3" stopOpacity="0.58" />
            <stop offset="60%" stopColor="#FEF08A" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#FEF9C3" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="60" cy="50" r="42" fill="url(#mhknNoonHalo)" />
        <g
          className="animate-hero-ray-spin origin-[60px_50px]"
          stroke="#FEF08A"
          strokeWidth="3"
          strokeLinecap="round"
        >
          <line x1="60" y1="8" x2="60" y2="18" />
          <line x1="60" y1="82" x2="60" y2="92" />
          <line x1="18" y1="50" x2="28" y2="50" />
          <line x1="92" y1="50" x2="102" y2="50" />
          <line x1="30" y1="20" x2="37.5" y2="27.5" />
          <line x1="82.5" y1="72.5" x2="90" y2="80" />
          <line x1="90" y1="20" x2="82.5" y2="27.5" />
          <line x1="37.5" y1="72.5" x2="30" y2="80" />
        </g>
        <circle cx="60" cy="50" r="23" fill="url(#mhknNoonCore)" />
        <ellipse
          cx="53"
          cy="42"
          rx="7"
          ry="4.5"
          fill="#FFFFFF"
          fillOpacity="0.4"
          transform="rotate(-24 53 42)"
        />
        <path
          className="animate-hero-cloud-drift"
          d="M68 84h29a6.5 6.5 0 0 0 .6-13 9.5 9.5 0 0 0-17.8-1.4A7.5 7.5 0 0 0 68 84Z"
          fill="#FFFFFF"
          fillOpacity="0.72"
        />
      </svg>
    );
  }

  if (period === 'sore') {
    return (
      <svg
        viewBox="0 0 120 104"
        role="img"
        aria-label={ariaLabel}
        className="w-[56px] h-[48px] sm:w-[64px] sm:h-[54px] -ml-1 shrink-0 drop-shadow-[0_4px_14px_rgba(251,146,60,0.38)]"
      >
        <defs>
          <linearGradient id="mhknSunsetCore" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="52%" stopColor="#FB923C" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
          <radialGradient id="mhknSunsetHalo" cx="50%" cy="62%" r="52%">
            <stop offset="0%" stopColor="#FDBA74" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#FB923C" stopOpacity="0" />
          </radialGradient>
          <clipPath id="mhknHorizonClip">
            <rect x="0" y="0" width="120" height="69" />
          </clipPath>
        </defs>
        <circle cx="60" cy="64" r="40" fill="url(#mhknSunsetHalo)" />
        <g clipPath="url(#mhknHorizonClip)" className="animate-hero-sun-float">
          <g stroke="#FED7AA" strokeWidth="2.4" strokeLinecap="round" opacity="0.88">
            <line x1="60" y1="17" x2="60" y2="26" />
            <line x1="34" y1="29" x2="40.5" y2="35" />
            <line x1="86" y1="29" x2="79.5" y2="35" />
            <line x1="21" y1="51" x2="30" y2="53" />
            <line x1="99" y1="51" x2="90" y2="53" />
          </g>
          <circle cx="60" cy="62" r="24" fill="url(#mhknSunsetCore)" />
        </g>
        <line
          x1="12"
          y1="70"
          x2="108"
          y2="70"
          stroke="#FED7AA"
          strokeOpacity="0.86"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <line
          x1="28"
          y1="78"
          x2="92"
          y2="78"
          stroke="#FDBA74"
          strokeOpacity="0.58"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <line
          x1="42"
          y1="86"
          x2="78"
          y2="86"
          stroke="#FDBA74"
          strokeOpacity="0.38"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          className="animate-hero-cloud-drift"
          d="M14 44h28a6.2 6.2 0 0 0 .6-12.4 9.2 9.2 0 0 0-17.2-1.4A7 7 0 0 0 14 44Z"
          fill="#FFEDD5"
          fillOpacity="0.65"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 120 104"
      role="img"
      aria-label={ariaLabel}
      className="w-[56px] h-[48px] sm:w-[64px] sm:h-[54px] -ml-1 shrink-0 drop-shadow-[0_4px_14px_rgba(254,243,199,0.34)]"
    >
      <defs>
        <linearGradient id="mhknMoonCream" x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#FFFBEB" />
          <stop offset="65%" stopColor="#FEF3C7" />
          <stop offset="100%" stopColor="#FDE68A" />
        </linearGradient>
        <radialGradient id="mhknMoonGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FEF3C7" stopOpacity="0.36" />
          <stop offset="100%" stopColor="#FEF3C7" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="56" cy="52" r="38" fill="url(#mhknMoonGlow)" />
      <g className="animate-hero-sun-float">
        <path
          d="M69 23.5a26.5 26.5 0 1 0 13.2 49.5A22.2 22.2 0 0 1 69 23.5Z"
          fill="url(#mhknMoonCream)"
        />
      </g>
      <g fill="#FEF9C3">
        <path
          className="animate-hero-star-twinkle"
          d="M90 22l1.8 4.2 4.2 1.8-4.2 1.8L90 34l-1.8-4.2-4.2-1.8 4.2-1.8Z"
        />
        <path
          className="animate-hero-star-twinkle-delayed"
          d="M25 27l1.3 3.1 3.1 1.3-3.1 1.3L25 35.8l-1.3-3.1-3.1-1.3 3.1-1.3Z"
        />
        <circle cx="98" cy="49" r="2" className="animate-hero-star-twinkle-delayed" />
        <circle cx="84" cy="74" r="1.7" className="animate-hero-star-twinkle" />
        <circle cx="22" cy="67" r="1.5" className="animate-hero-star-twinkle" />
        <circle cx="38" cy="18" r="1.4" className="animate-hero-star-twinkle-delayed" />
      </g>
    </svg>
  );
};

interface DashboardHeroBannerProps {
  serverNow: Date;
  userName?: string;
  title: string;
  subtitle: string;
  pills?: HeroGlassPill[];
  actions?: React.ReactNode;
}

export const DashboardHeroBanner: React.FC<DashboardHeroBannerProps> = ({
  serverNow,
  userName,
  title,
  subtitle,
  pills = [],
  actions,
}) => {
  const periodConfig = useMemo(() => getWibPeriodConfig(serverNow), [serverNow]);
  const greetingText = userName
    ? `${periodConfig.greeting}, ${userName}`
    : periodConfig.greeting;

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="relative overflow-hidden rounded-[22px] sm:rounded-[26px] bg-[linear-gradient(92deg,#062C6B_0%,#0A4289_16%,#1059A8_31%,#1A73C1_46%,#2A8ED5_60%,#3FA5E3_74%,#56B9EC_88%,#6DC9F5_100%)] border border-white/45 px-4 py-3.5 sm:px-6 sm:pt-3.5 sm:pb-4 text-white shadow-[0_16px_42px_rgba(9,45,102,0.26),inset_0_1px_1px_rgba(255,255,255,0.5)]"
    >
      {/* Layer 1: Continuous Vertical Sky Luminance Blend + Soft Morning Sunbeam + Flowing Tech Wave Lines */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 300"
        preserveAspectRatio="none"
        className="pointer-events-none select-none absolute inset-0 z-[1] h-full w-full"
        fill="none"
      >
        <defs>
          <radialGradient id="mhknHeroSunGlow" cx="5%" cy="18%" r="44%">
            <stop offset="0%" stopColor="#FFF7C2" stopOpacity="0.34" />
            <stop offset="30%" stopColor="#BAE6FD" stopOpacity="0.14" />
            <stop offset="68%" stopColor="#38BDF8" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="mhknSkyHorizonSoft" cx="72%" cy="88%" r="48%">
            <stop offset="0%" stopColor="#B8E4FA" stopOpacity="0.32" />
            <stop offset="48%" stopColor="#7CCCF3" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#3FA5E3" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mhknHeroBeamA" x1="4%" y1="16%" x2="54%" y2="82%">
            <stop offset="0%" stopColor="#FEF9C3" stopOpacity="0.20" />
            <stop offset="48%" stopColor="#E0F2FE" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="mhknHeroBeamB" x1="5%" y1="16%" x2="62%" y2="42%">
            <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.16" />
            <stop offset="55%" stopColor="#BAE6FD" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="mhknWaveStroke" x1="18%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="32%" stopColor="#E0F2FE" stopOpacity="0.28" />
            <stop offset="72%" stopColor="#FFFFFF" stopOpacity="0.36" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.18" />
          </linearGradient>
        </defs>

        {/* Soft atmospheric sky-horizon glow matching the hospital photo sky */}
        <rect x="0" y="0" width="1200" height="300" fill="url(#mhknSkyHorizonSoft)" />

        {/* Warm ambient morning glow behind the sun icon */}
        <rect x="0" y="0" width="1200" height="300" fill="url(#mhknHeroSunGlow)" />

        {/* Delicate diagonal sunbeam rays fanning outward from the sun icon */}
        <polygon points="48,46 560,0 710,0 58,56" fill="url(#mhknHeroBeamB)" />
        <polygon points="50,50 760,115 680,195 44,58" fill="url(#mhknHeroBeamA)" />
        <polygon points="46,54 510,275 375,300 40,60" fill="url(#mhknHeroBeamA)" />

        {/* Subtle circular lens-flare bokeh echoes along diagonal ray */}
        <circle cx="210" cy="92" r="18" fill="#E0F2FE" fillOpacity="0.06" />
        <circle cx="318" cy="122" r="10" fill="#FEF9C3" fillOpacity="0.08" />
        <circle cx="426" cy="152" r="24" fill="#BAE6FD" fillOpacity="0.04" />

        {/* Thin flowing white integrated-technology wave lines behind the hospital building */}
        <path
          d="M220 300 C430 220, 620 265, 815 170 C955 102, 1085 130, 1200 58"
          stroke="url(#mhknWaveStroke)"
          strokeWidth="1.4"
        />
        <path
          d="M255 300 C455 232, 635 274, 830 184 C970 118, 1095 144, 1200 76"
          stroke="url(#mhknWaveStroke)"
          strokeWidth="1.1"
          opacity="0.82"
        />
        <path
          d="M290 300 C480 246, 650 282, 845 198 C985 134, 1105 158, 1200 94"
          stroke="url(#mhknWaveStroke)"
          strokeWidth="0.95"
          opacity="0.64"
        />
        <path
          d="M325 300 C505 260, 665 290, 860 212 C1000 150, 1115 172, 1200 112"
          stroke="url(#mhknWaveStroke)"
          strokeWidth="0.85"
          opacity="0.46"
        />
        <path
          d="M410 300 C575 186, 710 156, 860 228 C985 288, 1100 205, 1200 140"
          stroke="#FFFFFF"
          strokeOpacity="0.22"
          strokeWidth="1.2"
        />
      </svg>

      {/* Layer 2: New Mayapada Hospital Building Photo (Seamless Feathered Right-Crop with Zero Hard Edge or Baked-In Text) */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-y-0 right-0 z-[2] h-full aspect-[1.46/1] max-w-[48%] sm:max-w-[44%] overflow-hidden opacity-35 sm:opacity-55 lg:opacity-100 [mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.08)_5%,rgba(0,0,0,0.30)_11%,rgba(0,0,0,0.62)_18%,rgba(0,0,0,0.88)_25%,rgba(0,0,0,0.97)_31%,black_37%,black_100%)]"
      >
        <img
          src="/assets/aistudio/image_9c23b1c9.png"
          alt="Gedung Mayapada Hospital Kuningan"
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          className="pointer-events-none select-none absolute right-[-5.6%] top-[49%] -translate-y-1/2 h-[106%] w-auto max-w-none"
        />
      </div>

      {/* Layer 3: Ultra-Smooth Multi-Stop Contrast Scrim (No Abrupt Color Break or Seam Across Banner) */}
      <div
        aria-hidden="true"
        className="pointer-events-none lg:hidden absolute inset-0 z-[2] bg-[linear-gradient(104deg,rgba(6,44,107,0.86)_0%,rgba(10,66,137,0.72)_34%,rgba(26,115,193,0.44)_64%,rgba(63,165,227,0.18)_86%,rgba(109,201,245,0)_100%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:block absolute inset-0 z-[2] bg-[linear-gradient(92deg,rgba(6,44,107,0.52)_0%,rgba(10,66,137,0.40)_18%,rgba(16,89,168,0.24)_34%,rgba(26,115,193,0.11)_48%,rgba(42,142,213,0.03)_60%,rgba(63,165,227,0)_70%)]"
      />

      {/* Layer 4: Delicate Small White Birds Flying in Upper-Right Open Sky */}
      <svg
        aria-hidden="true"
        viewBox="0 0 240 110"
        className="pointer-events-none select-none hidden sm:block absolute top-1.5 right-3 sm:right-6 z-[3] w-24 sm:w-32 h-12 sm:h-14"
        fill="none"
      >
        <path
          d="M148 24c3.4-4.2 8.5-5 12.8-1.6 2.5-4.2 6.8-5.8 11-3.2-3.4 0.8-6.8 3.2-8.5 6.6-4.2-2.5-9.2-2.5-15.3-1.8Z"
          fill="#FFFFFF"
          fillOpacity="0.88"
        />
        <path
          d="M180 18c2.4-3 6-3.6 9-1.2 1.8-2.8 4.8-4 7.8-2.2-2.4 0.6-4.6 2.3-5.9 4.7-3-1.7-6.6-1.7-10.9-1.3Z"
          fill="#FFFFFF"
          fillOpacity="0.82"
        />
        <path
          d="M126 32c2.2-2.6 5.4-3.1 8-1 1.5-2.3 4.2-3.3 6.8-1.9-2.1 0.5-4 2-5.2 4-2.6-1.5-5.9-1.5-9.6-1.1Z"
          fill="#FFFFFF"
          fillOpacity="0.72"
        />
      </svg>

      {/* Subtle Time-of-Day Atmospheric Tint on Left Side */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-[3] transition-all duration-700 ${periodConfig.overlayClassName}`}
      />

      {/* Specular Top Glass Highlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-[4] h-px bg-gradient-to-r from-transparent via-white/80 to-transparent"
      />

      {/* Main Content Layout: Top-Left (Greeting -> Divider -> Title -> Full Description), Bottom-Right (3 Stat Pills + Download Monthly Report) */}
      <div className="relative z-10 flex flex-col justify-between">
        {/* Left Column — ~55-60% Width on Desktop; Top-Right Remains Open for Building Photo */}
        <div className="min-w-0 w-full lg:w-[58%] lg:max-w-[58%] flex flex-col">
          {/* Greeting Row: Celestial Illustration Left of Full Unwrapped Name & Tagline */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            <CelestialIllustration
              period={periodConfig.period}
              ariaLabel={periodConfig.ariaLabel}
            />
            <div className="min-w-0 flex-1">
              <p className="text-[15.5px] sm:text-[18.5px] font-semibold tracking-tight text-white/95 leading-snug break-words drop-shadow-[0_1px_4px_rgba(6,32,74,0.34)]">
                {greetingText}
              </p>
              <p className="mt-0.5 text-[12.5px] sm:text-[14px] italic text-sky-100/95 leading-snug drop-shadow-[0_1px_2px_rgba(6,32,74,0.22)]">
                {periodConfig.tagline}
              </p>
            </div>
          </div>

          {/* Thin Semi-Transparent Divider Directly Above Title */}
          <div className="my-1.5 border-t border-white/25 max-w-[540px]" />

          {/* Primary Focal Point: Unchanged Bold White Dashboard Title Tight Below Divider */}
          <h1 className="text-[20px] sm:text-[26px] md:text-[28px] lg:text-[32px] xl:text-[34px] font-extrabold tracking-tight text-white leading-[1.15] sm:leading-[1.1] max-w-[560px] text-balance drop-shadow-[0_2px_8px_rgba(6,32,74,0.34)]">
            {title}
          </h1>

          {/* Full Uncut Description (~12-12.5px, 85-90% White, No Ellipsis or Line-Clamp) */}
          <p className="mt-1.5 text-[12px] sm:text-[12.5px] text-white/90 leading-[1.45] sm:leading-[1.4] max-w-[560px] drop-shadow-[0_1px_2px_rgba(6,32,74,0.2)]">
            {subtitle}
          </p>
        </div>

        {/* Bottom-Right Row: 3 Uniform White Frosted Stat Buttons + Download Monthly Report Aligned Horizontally with Elegant Drop Shadows */}
        {(pills.length > 0 || actions) && (
          <div className="mt-3 flex flex-wrap items-center justify-start lg:justify-end gap-1.5 sm:gap-2">
            {pills.map((pill) => (
              <div
                key={pill.label}
                className="inline-flex items-center gap-1.5 h-8 rounded-full bg-white/95 backdrop-blur-md border border-white px-3 sm:px-3.5 text-[11px] sm:text-xs text-[#003F70] shadow-[0_6px_18px_rgba(6,36,78,0.22),0_2px_6px_rgba(6,36,78,0.12)] whitespace-nowrap shrink-0 max-w-full"
              >
                <span className="font-semibold text-[#004E82]/90">{pill.label}</span>
                <span className="font-mono font-extrabold text-[#003663] tabular-nums">
                  {pill.value}
                </span>
              </div>
            ))}
            {actions}
          </div>
        )}
      </div>
    </motion.section>
  );
};
