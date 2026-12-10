/* =========================================================
   TrustX Ledger — Today payment milestones, party burst, sound & haptics
   -----------------------------------------------------------------
   Notifies the owner/shop whenever today's collected payments cross
   each ₹500 step (₹500, ₹1,000, ₹1,500, ₹2,000, ...).

   Four signals fire together:
     1. Haptics  — celebratory multi-pulse via navigator.vibrate()
     2. Sound    — synthesized Web Audio ascending party chord chime
                   (with cha-ching.mp3 fallback if AudioContext is locked)
     3. Party    — confetti + gold/silver coin shower across the viewport
     4. Notice   — collectible badge unlock + banner + browser Notification
   ========================================================= */

import { formatINR } from "./utils.js";

/** Each milestone step is ₹500 = 50,000 paise. */
export const MILESTONE_STEP_PAISE = 50000;
export const MILESTONE_STEP_RUPEES = 500;

const STORAGE_PREFIX = "trustx:milestone:";
const CHA_CHING_URL = new URL("../assets/cha-ching.mp3", import.meta.url).href;
const GOLD_COIN_URL = new URL("../assets/coin-gold.svg", import.meta.url).href;
const SILVER_COIN_URL = new URL("../assets/coin-silver.svg", import.meta.url).href;

const CONFETTI_COLORS = [
  "#f5a623",
  "#1f7a42",
  "#5b5bd6",
  "#ef4444",
  "#38bdf8",
  "#a855f7",
  "#fbbf24",
];

let audioCtx = null;
let audioUnlocked = false;
let fallbackAudio = null;

/** Highest ₹500 milestone reached for `paidPaise` (0 if below ₹500). */
export function milestoneLevelForPaise(paidPaise) {
  const paise = Number(paidPaise);
  if (!Number.isFinite(paise) || paise < MILESTONE_STEP_PAISE) return 0;
  return Math.floor(paise / MILESTONE_STEP_PAISE) * MILESTONE_STEP_RUPEES;
}

/**
 * Compute all ₹500 steps newly crossed between `previousRupees` and `paidPaise`.
 * Returns `{ highestRupees, crossed: number[] }`.
 */
export function detectCrossedMilestones(paidPaise, previousRupees = 0) {
  const highestRupees = milestoneLevelForPaise(paidPaise);
  const prev = Math.max(0, Math.floor(Number(previousRupees) || 0));
  const crossed = [];
  if (highestRupees > prev) {
    const start = Math.floor(prev / MILESTONE_STEP_RUPEES) * MILESTONE_STEP_RUPEES + MILESTONE_STEP_RUPEES;
    for (let r = start; r <= highestRupees; r += MILESTONE_STEP_RUPEES) {
      crossed.push(r);
    }
  }
  return { highestRupees, crossed };
}

/** Progress toward the next ₹500 milestone. */
export function nextMilestoneInfo(paidPaise) {
  const paise = Math.max(0, Math.round(Number(paidPaise) || 0));
  const currentRupees = milestoneLevelForPaise(paise);
  const nextRupees = currentRupees + MILESTONE_STEP_RUPEES;
  const nextPaise = nextRupees * 100;
  const stepBasePaise = currentRupees * 100;
  const remainingPaise = Math.max(0, nextPaise - paise);
  const pct = Math.min(
    100,
    Math.max(0, Math.round(((paise - stepBasePaise) / MILESTONE_STEP_PAISE) * 100)),
  );
  return {
    currentRupees,
    nextRupees,
    remainingPaise,
    pct,
    collectedCount: Math.floor(currentRupees / MILESTONE_STEP_RUPEES),
  };
}

/**
 * Build the collectible milestone badges list for `paidPaise`.
 * Always includes all unlocked steps plus at least the next 2 upcoming
 * steps (minimum `minCount` badges total) so staff always see what they
 * collected and the next targets to earn.
 */
export function milestoneBadgesModel(paidPaise, minCount = 4) {
  const { currentRupees, nextRupees } = nextMilestoneInfo(paidPaise);
  const maxRupees = Math.max(
    minCount * MILESTONE_STEP_RUPEES,
    nextRupees + MILESTONE_STEP_RUPEES,
  );
  const badges = [];
  for (let r = MILESTONE_STEP_RUPEES; r <= maxRupees; r += MILESTONE_STEP_RUPEES) {
    badges.push({
      rupees: r,
      unlocked: r <= currentRupees,
      isNext: r === nextRupees,
    });
  }
  return badges;
}

/* ---------------- Local persistence per business day ---------------- */

function storageAvailable() {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}

export function readMilestoneState(dateKey) {
  if (!dateKey || !storageAvailable()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + dateKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      highestRupees: Math.max(0, Number(parsed.highestRupees) || 0),
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    return null;
  }
}

function writeMilestoneState(dateKey, state) {
  if (!dateKey || !storageAvailable()) return;
  try {
    window.localStorage.setItem(STORAGE_PREFIX + dateKey, JSON.stringify(state));
    /* Prune old day entries so localStorage stays tiny across months. */
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX) && k !== STORAGE_PREFIX + dateKey) {
        keys.push(k);
      }
    }
    keys.sort();
    while (keys.length > 6) {
      window.localStorage.removeItem(keys.shift());
    }
  } catch {
    /* Quota / private-mode storage failures are non-fatal. */
  }
}

/* ---------------- Haptics ---------------- */

/** Celebratory multi-pulse haptic pattern for payment milestones. */
export function triggerMilestoneHaptic() {
  try {
    if (typeof window !== "undefined" && window.navigator && typeof window.navigator.vibrate === "function") {
      return window.navigator.vibrate([32, 42, 42, 42, 90, 48, 120]);
    }
  } catch {
    /* Browsers without Vibration API simply skip haptics. */
  }
  return false;
}

/* ---------------- Web Audio party chime ---------------- */

function ensureAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

/**
 * Unlock audio on first user tap/keypress so async milestone updates
 * (like a live Firestore snapshot arriving later) can play immediately.
 */
export function wireMilestoneAudioUnlock() {
  if (typeof document === "undefined" || audioUnlocked) return;
  const unlock = () => {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    if (!fallbackAudio && typeof Audio !== "undefined") {
      try {
        fallbackAudio = new Audio(CHA_CHING_URL);
        fallbackAudio.preload = "auto";
      } catch {
        /* Ignore Audio construction errors. */
      }
    }
    audioUnlocked = true;
    document.removeEventListener("pointerdown", unlock, true);
    document.removeEventListener("keydown", unlock, true);
  };
  document.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  document.addEventListener("keydown", unlock, { capture: true, passive: true });
}

function playFallbackAudio() {
  try {
    if (typeof Audio === "undefined") return;
    const el = fallbackAudio || new Audio(CHA_CHING_URL);
    el.currentTime = 0;
    const p = el.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    /* Ignore blocked autoplay. */
  }
}

/**
 * Play a warm, ascending celebratory party chime (C5 -> E5 -> G5 -> C6
 * with a bright E6/G6 sparkle chord bloom).
 */
export async function playMilestoneSound() {
  const ctx = ensureAudioContext();
  if (!ctx) {
    playFallbackAudio();
    return false;
  }

  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (ctx.state !== "running") {
      playFallbackAudio();
      return false;
    }

    const now = ctx.currentTime + 0.015;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.45, now);
    master.connect(ctx.destination);

    /* Ascending C major fanfare -> celebratory chord bloom (Hz). */
    const notes = [
      { freq: 523.25, delay: 0.0, dur: 0.28, gain: 0.25 },
      { freq: 659.25, delay: 0.075, dur: 0.3, gain: 0.27 },
      { freq: 783.99, delay: 0.15, dur: 0.34, gain: 0.3 },
      { freq: 1046.5, delay: 0.225, dur: 0.72, gain: 0.36 },
      { freq: 1318.51, delay: 0.255, dur: 0.68, gain: 0.2 },
      { freq: 1567.98, delay: 0.285, dur: 0.64, gain: 0.16 },
    ];

    for (const n of notes) {
      const start = now + n.delay;
      const stop = start + n.dur;

      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const env = ctx.createGain();
      const overGain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, start);

      overtone.type = "triangle";
      overtone.frequency.setValueAtTime(n.freq * 2, start);
      overGain.gain.setValueAtTime(0.14, start);

      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(n.gain, start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, stop);

      osc.connect(env);
      overtone.connect(overGain);
      overGain.connect(env);
      env.connect(master);

      osc.start(start);
      overtone.start(start);
      osc.stop(stop + 0.02);
      overtone.stop(stop + 0.02);
    }

    return true;
  } catch {
    playFallbackAudio();
    return false;
  }
}

/* ---------------- Party confetti + coin burst ---------------- */

/**
 * Shower celebratory confetti ribbons and spinning coins across the screen.
 * Purely decorative (`pointer-events: none`), auto-removes cleanly, and
 * skips animation when the user prefers reduced motion.
 */
export function launchMilestonePartyBurst() {
  if (typeof document === "undefined" || !document.body) return;
  try {
    if (
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
  } catch {
    /* Ignore matchMedia errors. */
  }

  const wrap = document.createElement("div");
  wrap.className = "party-confetti-overlay";
  wrap.setAttribute("aria-hidden", "true");

  const CONFETTI_COUNT = 34;
  for (let i = 0; i < CONFETTI_COUNT; i++) {
    const piece = document.createElement("span");
    piece.className = "party-confetti" + (i % 3 === 0 ? " is-ribbon" : i % 5 === 0 ? " is-dot" : "");
    const left = 6 + Math.random() * 88;
    const drift = (Math.random() - 0.5) * 220;
    const fall = 520 + Math.random() * 440;
    const spin = (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540);
    const delay = Math.round(Math.random() * 340);
    const dur = Math.round(1350 + Math.random() * 750);
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];

    piece.style.left = left.toFixed(1) + "%";
    piece.style.backgroundColor = color;
    piece.style.setProperty("--cx", drift.toFixed(0) + "px");
    piece.style.setProperty("--cy", fall.toFixed(0) + "px");
    piece.style.setProperty("--cr", spin.toFixed(0) + "deg");
    piece.style.animationDelay = delay + "ms";
    piece.style.animationDuration = dur + "ms";
    wrap.appendChild(piece);
  }

  const COIN_COUNT = 10;
  for (let i = 0; i < COIN_COUNT; i++) {
    const coin = document.createElement("img");
    coin.className = "party-coin";
    coin.alt = "";
    coin.decoding = "async";
    coin.src = i % 2 === 0 ? GOLD_COIN_URL : SILVER_COIN_URL;
    const left = 12 + Math.random() * 76;
    const drift = (Math.random() - 0.5) * 180;
    const fall = 480 + Math.random() * 380;
    const size = Math.round(20 + Math.random() * 12);
    const delay = Math.round(Math.random() * 260);
    const dur = Math.round(1450 + Math.random() * 600);

    coin.style.left = left.toFixed(1) + "%";
    coin.style.width = size + "px";
    coin.style.height = size + "px";
    coin.style.setProperty("--cx", drift.toFixed(0) + "px");
    coin.style.setProperty("--cy", fall.toFixed(0) + "px");
    coin.style.animationDelay = delay + "ms";
    coin.style.animationDuration = dur + "ms";
    wrap.appendChild(coin);
  }

  document.body.appendChild(wrap);
  window.setTimeout(() => wrap.remove(), 2600);
}

/* ---------------- Browser notification helper ---------------- */

export function browserNotificationStatus() {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

export async function requestBrowserNotifications() {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission || "denied";
  }
}

function showBrowserNotification(rupees, paidPaise) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (window.Notification.permission !== "granted") return;
  try {
    const title = "🎉 ₹" + rupees.toLocaleString("en-IN") + " milestone unlocked!";
    const body = "Today's collected payments hit " + formatINR(paidPaise) + ".";
    const n = new window.Notification(title, {
      body,
      icon: "assets/icon-owner-192.png",
      badge: "assets/icon-owner-192.png",
      tag: "trustx-milestone-" + rupees,
    });
    window.setTimeout(() => n.close(), 6000);
  } catch {
    /* Some mobile browsers require ServiceWorkerRegistration.showNotification;
       falling back silently keeps the in-app banner reliable. */
  }
}

/* ---------------- Evaluator ---------------- */

/**
 * Evaluate today's collected paise against ₹500 milestones.
 *
 * When `isInitialBaseline` is true and no milestone record exists yet for
 * `dateKey`, the current highest ₹500 step is saved quietly as today's
 * starting baseline so opening an already-busy day does not blast an alert
 * for past sales. Any subsequent step crossed during the session fires
 * party confetti, sound, haptics, and callback `onMilestone`.
 */
export function evaluateTodayPaymentMilestone({
  dateKey,
  paidPaise,
  isInitialBaseline = false,
  party = true,
  onMilestone = null,
} = {}) {
  if (!dateKey) return { crossed: [], highestRupees: 0 };

  const stored = readMilestoneState(dateKey);
  const highestNow = milestoneLevelForPaise(paidPaise);

  if (!stored && isInitialBaseline) {
    const seededEvents = highestNow >= MILESTONE_STEP_RUPEES
      ? [{ rupees: highestNow, paidPaise: Math.round(Number(paidPaise) || 0), at: Date.now(), seeded: true }]
      : [];
    writeMilestoneState(dateKey, { highestRupees: highestNow, events: seededEvents });
    return { crossed: [], highestRupees: highestNow };
  }

  const prevRupees = stored ? stored.highestRupees : 0;
  const { highestRupees, crossed } = detectCrossedMilestones(paidPaise, prevRupees);
  if (!crossed.length) {
    if (!stored) writeMilestoneState(dateKey, { highestRupees: 0, events: [] });
    return { crossed: [], highestRupees };
  }

  const topRupees = crossed[crossed.length - 1];
  const events = (stored ? stored.events : []).slice(-19);
  for (const r of crossed) {
    events.push({ rupees: r, paidPaise: Math.round(Number(paidPaise) || 0), at: Date.now() });
  }
  writeMilestoneState(dateKey, { highestRupees, events });

  triggerMilestoneHaptic();
  playMilestoneSound();
  if (party) launchMilestonePartyBurst();
  showBrowserNotification(topRupees, paidPaise);

  if (typeof onMilestone === "function") {
    onMilestone({
      rupees: topRupees,
      crossed,
      paidPaise: Math.round(Number(paidPaise) || 0),
      dateKey,
    });
  }

  return { crossed, highestRupees };
}
