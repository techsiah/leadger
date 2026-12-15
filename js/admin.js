/* =========================================================
   TrustX Ledger — Owner console (admin.html)
   -----------------------------------------------------------------
   A shell page like every other protected screen. The sidebar, top
   bar, user chip, install controls and mobile tab bar come from
   js/shell.js; the console is reached from the sidebar's Management
   section rather than from the shop's daily navigation, and behind
   the same admin role the rules already answer for (see auth.js /
   firestore.rules).

   WHAT IS ITS OWN IS THE PAPER.
   Inside the shell, the four sections sit on the receipt sheet the
   dashboard prints its figures on — same stat cards, same stamp, same
   tear edge — and the sidebar's one "Owner console" link is enough to
   get back here. Switching section is a chip inside the receipt, not
   a page load: the month the owner was reading survives a look at Shop
   and is still there on the way back.

    FOUR SECTIONS, IN THE ORDER THEY ARE NEEDED
       money  — today and the month so far, at a glance: a greeting over
                the month's hero net, the tiles, the collection mix and
                the spending donut, all drawn from figures already read
       month  — one month's days, day by day, with the totals
       day    — close or re-open any day, and check it adds up
       shop   — the services sold, and the browsers allowed to sell

   What this shares with the rest of the app is the arithmetic, the
   caches and the rules: this page reads through js/ledger.js rather
   than talking to Firebase itself, so a rupee shown here is the same
   rupee the day head holds.

   What an owner does NOT need is deliberately absent: the free-plan
   usage meter and the all-data transaction browser went when this
   page was rebuilt, because neither answers a question about the
   shop. See docs/PAGES.md.
   ========================================================= */

import { toast, confirm, setLoading, openModal, closeModal } from "./app.js";
import {
  formatINR,
  formatDateKey,
  formatKolkataTime,
  formatKolkataLong,
  escapeHtml,
  isValidDateKey,
  todayKolkata,
  paiseToInput,
  rateToPaise,
} from "./utils.js";
import {
  currentYearMonth,
  shiftMonth,
  shiftDayKey,
  monthLabel,
  monthBounds,
  dayCellLabel,
  headTotalsThroughDay,
} from "./calendar.js";
import { DAY_STATE } from "./day-heads.js";
import {
  auditDayCounters,
  describeAudit,
  planDayRepair,
  AUDIT_STATUS,
} from "./day-audit.js";
import { findMissingCatalogServices, SERVICE_CATALOG } from "./service-catalog.js";
import {
  fetchServices,
  createService,
  seedDefaultServices,
  updateService,
  fetchTransactions,
  fetchMonthHeads,
  fetchMonthLeaves,
  fetchMonthExpenses,
  fetchTodaySummary,
  fetchDayState,
  subscribeDayHead,
  markDayLeave,
  unmarkDayLeave,
  repairDayHead,
  closeDay,
  reopenDay,
} from "./ledger.js";
import {
  wireMilestoneAudioUnlock,
  evaluateTodayPaymentMilestone,
  nextMilestoneInfo,
  milestoneBadgesModel,
  readMilestoneState,
  playMilestoneSound,
  triggerMilestoneHaptic,
  launchMilestonePartyBurst,
  browserNotificationStatus,
  requestBrowserNotifications,
} from "./milestones.js";
import {
  reportError,
  listAccessGrants,
  revokeGrant,
  restoreGrant,
  removeGrant,
  grantAdminAccess,
  AuthError,
} from "./auth.js";

/**
 * Icons, keyed by the chip, the figure and the section they belong to.
 *
 * The five figure icons are the dashboard's own paths, copied rather than
 * invented, so the same rupee carries the same mark on both sheets.
 */
function svg(id) {
  const paths = {
    money: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><path d="M7 15h4"/>',
    month: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    day: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    shop: '<path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/>',
    services: '<path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/>',
    devices: '<rect x="2" y="4" width="20" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    /* How a sale was paid, for the collection-mix and day-sales rows. */
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10h.01M18 14h.01"/>',
    upi: '<path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    /* The dashboard's five figure marks, unchanged. */
    taken: '<path d="M3 17l5-5 4 4 8-8"/><path d="M15 8h5v5"/>',
    collected: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10h.01M18 14h.01"/>',
    due: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    expenses: '<circle cx="12" cy="12" r="9"/><path d="M7 12h10"/><path d="M12 7v10"/>',
    net: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
  };
  return (
    '<svg class="stat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (paths[id] || "") +
    "</svg>"
  );
}

/* =========================================================
   State

   One object, read by every pane. The panes stay in the DOM when
   the tabs switch, so the month the owner was reading survives a
   look at the Shop tab and is still there on the way back.
   ========================================================= */
const state = {
  /** Which of the four panes is on screen. */
  tab: "money",
  /** `YYYY-MM` for the month report and the month-at-a-glance tile row. */
  month: currentYearMonth(),
  /** The business day the Day tab is pointed at. */
  dayKey: todayKolkata(),
  /** This browser's own grant uid, so the registry can say "this browser". */
  thisUid: null,
  /** The signed-in owner, for the account sheet and the app-bar avatar. */
  user: null,
  /** This browser's grant, for the account sheet's role and browser label. */
  grant: null,
  /** True after the initial Money load sets today's baseline. */
  moneyBooted: false,
  /** Latest collected total seen for today (paise). */
  todayPaidPaise: 0,
  /** Active Firestore listener unsubscribe for today's day head. */
  stopTodayWatch: null,
  /** Which business day `stopTodayWatch` is currently observing. */
  watchedDateKey: "",
  /** True while this session may still show the update introduction. */
  whatsNew: false,
};

/* =========================================================
   Boot and gate

   The shell has already done the first half of the gate before
   calling in: it resolved the session, proved an active access grant
   (requireAccess), drew the sidebar, top bar, user chip and mobile
   tab bar, and handed us ctx. What is left is the admin role, which
   the shop code does not carry.
   ========================================================= */

/**
 * Paint the console into the shell's page. Called by initAppShell().
 *
 * Only the admin proof is ours. The rules are the only thing that can
 * answer "is this account an admin?", because the allowlist is
 * unreadable by any client — so an admin-scope proof is asked for and
 * the backend decides. A shop account costs one refused write and no
 * UI guesswork; an owner arriving with the right Google account is
 * promoted without leaving the page. ctx.isAdmin is the shell's read
 * of the grant it already fetched, not an assumption from a session.
 */
function setBootStatus(text) {
  const status = document.getElementById("ownBootStatus");
  if (status) status.textContent = text;
}

export async function renderOwnerConsole(ctx) {
  if (!ctx) return;

  state.thisUid = (ctx.grant && ctx.grant.uid) || null;
  state.user = ctx.user || null;
  state.grant = ctx.grant || null;
  /* Decided before the first pane paints, so the card's "New" tag and the
     introduction agree about whether this is the first look. */
  state.whatsNew = !whatsNewSeen();
  mountChips();

  if (!ctx.isAdmin) {
    setBootStatus("Checking owner permission");
    try {
      await grantAdminAccess();
    } catch (err) {
      /* `not-authorized` is the ordinary answer for a shop account and
         needs no noise. Anything else is a real fault — say so, rather
         than letting it read as "you are simply not the owner". */
      if (!(err instanceof AuthError) || err.code !== "not-authorized") {
        toast(reportError(err), "error");
      }
      renderLocked();
      return;
    }
  }

  setBootStatus("Opening the ledger");
  showConsole();
  wireMilestoneAudioUnlock();
  wireMoney();
  wireMonth();
  wireDay();
  wireShop();
  wireBell();
  wireSheets();
  wireSwipe();
  wireWhatsNew();

  /* The section the browser came back to, so a reload keeps the owner
     where they were rather than dropping them on the default one. */
  const wanted = new URLSearchParams(window.location.search).get("tab");
  await activateTab(TABS.some((t) => t.id === wanted) ? wanted : state.tab);
  watchTodayMilestones();
  scheduleWhatsNew();

  /* The shell owns the business-day clock and hands us the tick when it
     rolls over, so a console left open across it cannot go on reporting
     yesterday's takings under a "today" heading. Only the figures are
     re-read: the Day section's arrow deliberately points at days other
     than today and the owner must not be moved off one by the clock. */
  window.addEventListener("seva:owner-day-change", () => {
    state.moneyBooted = false;
    watchTodayMilestones();
    if (state.tab === "money") refreshPane();
  });
}

/** Swap the boot screen out for the console, or for the locked card. */
function showConsole() {
  const boot = document.getElementById("ownBoot");
  const consoleEl = document.getElementById("ownConsole");
  if (boot) boot.hidden = true;
  if (consoleEl) {
    consoleEl.hidden = false;
    consoleEl.classList.remove("fin-console-in");
    void consoleEl.offsetWidth;
    consoleEl.classList.add("fin-console-in");
  }
}

/**
 * A refused admin proof: the shell stays, the console does not.
 *
 * It lands in #mainContent rather than in the boot screen, because the
 * shell keeps painting this page even after the console has given up —
 * and the owner must still be able to pick another account from the
 * user chip instead of hunting for a sign-out button that the console
 * would have had to draw for itself.
 */
function renderLocked() {
  const boot = document.getElementById("ownBoot");
  const main = document.getElementById("mainContent");
  if (boot) boot.hidden = true;
  const host = main || boot;
  if (!host) return;
  host.hidden = false;
  host.innerHTML =
    '<div class="fin-locked-screen">' +
    '<div class="dash-receipt-wrapper fin-wrap fin-boot-wrap" role="alert">' +
    '<div class="auth-card receipt-card dash-receipt-card fin-phone fin-boot-card">' +
    '<div class="receipt-inner dash-receipt-inner fin-inner fin-boot">' +
    '<div class="fin-boot-head">' +
    '<img class="fin-boot-logo" src="assets/logo-owner.svg" alt="" width="30" height="30" />' +
    '<span class="fin-boot-brand">TrustX Ledger</span>' +
    '<span class="fin-boot-badge is-locked">LOCKED</span>' +
    "</div>" +
    '<hr class="fin-boot-rule" />' +
    '<div class="fin-boot-emblem is-locked" aria-hidden="true">' +
    '<div class="fin-boot-emblem-core">' +
    svg("day") +
    "</div></div>" +
    '<span class="fin-eyebrow">Owner console</span>' +
    '<h2 class="fin-boot-title">Console locked</h2>' +
    '<p class="fin-boot-sub">This page keeps the shop&rsquo;s money, its service list and the ' +
    "browsers allowed to open the ledger. Sign in with the owner&rsquo;s Google account to get in.</p>" +
    '<div class="fin-locked-actions">' +
    '<a class="btn btn-primary" href="admin-login.html?reason=not-admin">Switch account</a>' +
    '<a class="btn btn-secondary" href="admin-login.html">Sign in to the Owner console</a>' +
    "</div>" +
    '<div class="fin-boot-foot">OWNER ONLY &bull; TRUSTX LEDGER</div>' +
    "</div></div>" +
    '<div class="fin-boot-caption">TrustX Ledger &bull; Owner Console</div>' +
    "</div></div>";
}

/* =========================================================
   Sections

   Four receipt chips instead of four pages. They sit inside the sheet
   under its title, because they are choices about what to read on this
   sheet, not somewhere else to navigate to — the sidebar already holds
   the one link that says you are in the console at all.

   The title and the line under it follow the chip, so the sheet always
   says which question it is answering.
   ========================================================= */

const TABS = [
  {
    id: "money",
    label: "Money",
    icon: "money",
    title: "Home",
    sub: "Today, and the month so far",
  },
  {
    id: "month",
    label: "Month",
    icon: "month",
    title: "Month",
    sub: "One month, day by day",
  },
  {
    id: "day",
    label: "Day",
    icon: "day",
    title: "Day",
    sub: "Close, re-open, or check the day",
  },
  {
    id: "shop",
    label: "Shop",
    icon: "shop",
    title: "Shop",
    sub: "What you sell, and who may sell it",
  },
];

function mountChips() {
  const nav = document.getElementById("ownTabs");
  if (!nav) return;
  nav.innerHTML = TABS.map(
    (tab) =>
      '<button class="own-chip" type="button" data-tab="' + tab.id + '">' +
      svg(tab.icon) +
      "<span>" + escapeHtml(tab.label) + "</span>" +
      "</button>",
  ).join("");
  nav.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-tab]");
    if (btn) activateTab(btn.getAttribute("data-tab"));
  });
}

/* =========================================================
   App chrome — bottom sheets

   A phone app does not send the owner to another page to answer
   "who am I" or "how did today go", so both live in one bottom sheet
   that slides over the pane. The markup is in admin.html; these are
   the only handlers that open and close it.
   ========================================================= */

function sheetParts() {
  return {
    sheet: document.getElementById("finSheet"),
    scrim: document.getElementById("finSheetScrim"),
    title: document.getElementById("finSheetTitle"),
    body: document.getElementById("finSheetBody"),
    close: document.getElementById("finSheetClose"),
  };
}

/* Closing animates, so the hide lands a beat later. A sheet re-opened
   inside that beat (the bell tapped twice) must not be hidden by the
   old timer. */
let finSheetCloseTimer = 0;

/** Paint the sheet body, then slide the sheet up from the bottom edge. */
function openFinSheet(sheetTitle, bodyHtml) {
  const { sheet, scrim, title, body } = sheetParts();
  if (!sheet || !scrim || !title || !body) return;
  clearTimeout(finSheetCloseTimer);
  title.textContent = sheetTitle;
  body.innerHTML = bodyHtml;
  body.scrollTop = 0;
  scrim.hidden = false;
  sheet.hidden = false;
  document.body.classList.add("fin-sheet-open");
  requestAnimationFrame(() => {
    scrim.classList.add("is-open");
    sheet.classList.add("is-open");
  });
  sheet.querySelector(".fin-sheet-close")?.focus({ preventScroll: true });
}

function closeFinSheet() {
  const { sheet, scrim } = sheetParts();
  if (!sheet || !scrim || sheet.hidden) return;
  scrim.classList.remove("is-open");
  sheet.classList.remove("is-open");
  document.body.classList.remove("fin-sheet-open");
  clearTimeout(finSheetCloseTimer);
  finSheetCloseTimer = setTimeout(() => {
    sheet.hidden = true;
    scrim.hidden = true;
  }, 220);
}

function wireSheets() {
  const { scrim } = sheetParts();
  scrim?.addEventListener("click", closeFinSheet);
  document.getElementById("finSheetClose")?.addEventListener("click", closeFinSheet);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeFinSheet();
  });
  window.addEventListener("seva:owner-sheet", (event) => {
    const name = event.detail && event.detail.name;
    if (name === "account") openAccountSheet();
    else if (name === "notifications") openNotificationsSheet();
  });
}

function openAccountSheet() {
  const user = state.user || {};
  const name = user.displayName || user.email || "Owner";
  const email = user.email || "Signed in with Google";
  const role = state.grant && state.grant.role === "admin" ? "Owner" : "Shop";
  const label = (state.grant && state.grant.label) || "This browser";
  const avatar = user.photoURL
    ? '<img src="' + escapeHtml(user.photoURL) + '" alt="" />'
    : escapeHtml(
        String(name)
          .replace(/[^a-zA-Z0-9 ]/g, "")
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part[0] || "")
          .join("")
          .toUpperCase() || "Tx",
      );

  openFinSheet(
    "Account",
    '<div class="fin-account">' +
      '<div class="fin-account-avatar">' + avatar + "</div>" +
      '<div class="fin-account-meta">' +
      '<p class="fin-account-name">' + escapeHtml(name) + "</p>" +
      '<p class="fin-account-email">' + escapeHtml(email) + "</p>" +
      '<p class="fin-account-browser"><span class="fin-role-pill">' + escapeHtml(role) + "</span> " + escapeHtml(label) + "</p>" +
      "</div></div>" +
      '<div class="fin-sheet-actions">' +
      '<a class="fin-sheet-action" href="dashboard.html">' +
      '<span class="fin-sheet-action-ico">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/></svg>' +
      "</span><span><strong>Open the shop app</strong><small>Record a sale or check a day</small></span></a>" +
      '<a class="fin-sheet-action" href="index.html">' +
      '<span class="fin-sheet-action-ico">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11.5 12 3l9 8.5"/><path d="M5 10v11h14V10"/></svg>' +
      "</span><span><strong>Home page</strong><small>Back to the gateway</small></span></a>" +
      '<button type="button" class="fin-sheet-action fin-sheet-action-danger" data-fin-signout>' +
      '<span class="fin-sheet-action-ico">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>' +
      "</span><span><strong>Sign out</strong><small>Ask to confirm first</small></span></button>" +
      "</div>",
  );

  document.querySelector("[data-fin-signout]")?.addEventListener("click", () => {
    closeFinSheet();
    setTimeout(() => document.querySelector(".sidebar-footer .user-logout")?.click(), 180);
  });
}

/* =========================================================
   What's new

   One introduction per feature, shown once. The owner opens this screen
   to read the shop's money, not a changelog — so the announcement gets
   one visit, remembers itself on the device, and never comes back. The
   storage key names the feature it announced, so the next feature gets
   its own key instead of inheriting this one's dismissal.
   ========================================================= */

/** Where "the owner has seen the month-vs-month introduction" lives. */
const WHATS_NEW_KEY = "trustx.owner-whats-new.month-compare.v1";

/**
 * localStorage, or null.
 *
 * The try wraps the read of the global too: private-mode Safari throws on
 * touching localStorage at all. This is a nicety — it must never be the
 * thing that takes the console down.
 */
function whatsNewStore() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** True once this device has been shown the introduction. */
function whatsNewSeen() {
  const store = whatsNewStore();
  if (!store) return false;
  try {
    return store.getItem(WHATS_NEW_KEY) !== null;
  } catch {
    /* Cannot tell — show it again. Repeating a one-screen introduction is
       a far smaller failure than never showing one. */
    return false;
  }
}

function markWhatsNewSeen() {
  const store = whatsNewStore();
  if (!store) return;
  try {
    store.setItem(WHATS_NEW_KEY, "1");
  } catch {
    /* Out of quota, or private mode. Next visit introduces it again. */
  }
}

/**
 * The card's own "New" tag.
 *
 * It rides state.whatsNew, not storage: read the introduction and the tag
 * can stay for the rest of this session, but the next visit is not new any
 * more and the tag is gone. (The card re-renders on every refresh, so the
 * tag has to be re-decided each time rather than toggled once.)
 */
function paintWhatsNewBadge() {
  const badge = document.getElementById("moneyCompareNew");
  if (badge) badge.hidden = !state.whatsNew;
}

function openWhatsNew() {
  if (!state.whatsNew) return;
  const overlay = document.getElementById("ownWhatsNew");
  if (!overlay || overlay.classList.contains("is-open")) return;
  openModal(overlay);
  /* openModal focuses the first focusable, which here is "Got it". The
     button worth pressing is "Show me", so it takes the focus instead. */
  const primary = document.getElementById("ownWhatsNewShow");
  if (primary) window.setTimeout(() => primary.focus({ preventScroll: true }), 120);
}

/**
 * Close the introduction and remember it.
 *
 * `show` is "Show me": the screen moves to the card it was talking about.
 * Every other exit — the cross, the backdrop, Escape, "Got it" — counts as
 * read, because a prompt that comes back after a deliberate skip is worse
 * than no prompt at all.
 */
function dismissWhatsNew({ show = false } = {}) {
  const overlay = document.getElementById("ownWhatsNew");
  if (overlay) closeModal(overlay);
  markWhatsNewSeen();
  if (show) revealMonthCompare();
}

/** Put the month-vs-month card on screen and give it one short ring. */
async function revealMonthCompare() {
  const card = document.getElementById("moneyCompareCard");
  if (!card) return;
  if (state.tab !== "money") {
    try {
      await activateTab("money");
    } catch {
      /* The pane's own error toast already says what went wrong. */
    }
  }
  /* No comparison to draw (last month was empty) — point at the month
     figures the card would have sat under, rather than at a hidden card. */
  const target = card.hidden ? document.getElementById("monthTiles") : card;
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("own-spotlit");
  void target.offsetWidth;
  target.classList.add("own-spotlit");
  window.setTimeout(() => target.classList.remove("own-spotlit"), 2600);
}

function wireWhatsNew() {
  const overlay = document.getElementById("ownWhatsNew");
  if (!overlay) return;
  document.getElementById("ownWhatsNewClose")?.addEventListener("click", () => dismissWhatsNew());
  document.getElementById("ownWhatsNewLater")?.addEventListener("click", () => dismissWhatsNew());
  document.getElementById("ownWhatsNewShow")?.addEventListener("click", () => dismissWhatsNew({ show: true }));
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) dismissWhatsNew();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && overlay.classList.contains("is-open")) dismissWhatsNew();
  });
}

/**
 * Show the introduction, after the screen has settled.
 *
 * The install offer opens over this same pane on a first visit, and two
 * dialogs stacked on one another read as a bug — so this waits for the
 * screen to be clear. It waits a bounded number of times: a visit that
 * ends with the offer still open simply keeps the introduction for the
 * next one, since nothing has been marked as seen.
 */
function scheduleWhatsNew(tries = 0) {
  if (!state.whatsNew) return;
  if (document.querySelector(".modal-overlay.is-open")) {
    if (tries < 60) window.setTimeout(() => scheduleWhatsNew(tries + 1), 1000);
    return;
  }
  window.setTimeout(openWhatsNew, tries ? 200 : 800);
}

let milestoneBannerTimer = 0;

function markBellUnread() {
  const bell = document.getElementById("finBellBtn");
  if (!bell || bell.querySelector(".fin-dot")) return;
  const dot = document.createElement("span");
  dot.className = "fin-dot";
  dot.setAttribute("aria-hidden", "true");
  bell.appendChild(dot);
}

function showMilestoneBanner(milestone) {
  const { rupees, paidPaise } = milestone;
  markBellUnread();
  const host = document.querySelector("#ownConsole .fin-phone");
  if (!host) {
    toast("Milestone hit! ₹" + rupees.toLocaleString("en-IN") + " collected today.", "success", 5200);
    return;
  }

  host.querySelector(".fin-milestone-toast")?.remove();
  clearTimeout(milestoneBannerTimer);

  const banner = document.createElement("div");
  banner.className = "fin-milestone-toast";
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.innerHTML =
    '<div class="fin-milestone-toast-ico" aria-hidden="true">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>' +
    "</div>" +
    '<div class="fin-milestone-toast-copy">' +
    "<strong>Milestone hit! &#8377;" + escapeHtml(rupees.toLocaleString("en-IN")) + "</strong>" +
    "<small>Today&rsquo;s payments reached " + escapeHtml(formatINR(paidPaise)) + "</small>" +
    "</div>" +
    '<button type="button" class="fin-milestone-toast-close" aria-label="Dismiss notification">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
    "</button>";

  const dismiss = () => {
    clearTimeout(milestoneBannerTimer);
    banner.classList.add("is-leaving");
    window.setTimeout(() => banner.remove(), 200);
  };

  banner.addEventListener("click", (event) => {
    if (event.target.closest(".fin-milestone-toast-close")) {
      dismiss();
      return;
    }
    dismiss();
    openNotificationsSheet();
  });

  host.appendChild(banner);
  window.requestAnimationFrame(() => banner.classList.add("is-open"));
  milestoneBannerTimer = window.setTimeout(dismiss, 5200);
}

function renderOwnMilestones(paidPaise) {
  const strip = document.getElementById("ownMilestoneStrip");
  if (!strip) return;
  const info = nextMilestoneInfo(paidPaise);
  const badges = milestoneBadgesModel(paidPaise, 4);
  const checkSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
  const targetSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>';
  const lockSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';

  strip.innerHTML =
    '<div class="fin-milestone-head">' +
    "<span>Today\u2019s milestones</span>" +
    '<span class="fin-milestone-next">' +
    (info.collectedCount > 0 ? info.collectedCount + " collected" : "Goal: \u20B9500") +
    "</span>" +
    "</div>" +
    '<div class="fin-milestone-track" aria-hidden="true"><span class="fin-milestone-fill" style="width:' + info.pct + '%"></span></div>' +
    '<p class="fin-milestone-sub">' + escapeHtml(formatINR(info.remainingPaise)) + " away from \u20B9" + escapeHtml(info.nextRupees.toLocaleString("en-IN")) + "</p>" +
    '<div class="fin-milestone-chips">' +
    badges
      .map((b) => {
        const cls = b.unlocked ? "is-unlocked" : b.isNext ? "is-next" : "is-locked";
        const ico = b.unlocked ? checkSvg : b.isNext ? targetSvg : lockSvg;
        return (
          '<span class="fin-milestone-badge ' + cls + '">' +
          ico +
          "<span>\u20B9" + escapeHtml(b.rupees.toLocaleString("en-IN")) + "</span>" +
          "</span>"
        );
      })
      .join("") +
    "</div>";
}

function handleTodayPayment(paidPaise, isInitialBaseline) {
  const safePaid = Math.max(0, Math.round(Number(paidPaise) || 0));
  state.todayPaidPaise = safePaid;
  renderOwnMilestones(safePaid);
  return evaluateTodayPaymentMilestone({
    dateKey: todayKolkata(),
    paidPaise: safePaid,
    isInitialBaseline,
    onMilestone: showMilestoneBanner,
  });
}

function watchTodayMilestones() {
  const todayKey = todayKolkata();
  if (state.watchedDateKey === todayKey && state.stopTodayWatch) return;
  if (typeof state.stopTodayWatch === "function") {
    state.stopTodayWatch();
    state.stopTodayWatch = null;
  }
  state.watchedDateKey = todayKey;
  state.stopTodayWatch = subscribeDayHead(todayKey, (snap) => {
    const collectedPaise = Number(snap.counters && snap.counters.collectedPaise) || 0;
    handleTodayPayment(collectedPaise, snap.initial && !state.moneyBooted);
    if (!snap.initial) {
      if (state.tab === "money" || (state.tab === "day" && state.dayKey === snap.dateKey)) {
        refreshPane();
      }
    }
  });
}

function milestoneChipsMarkup(highestRupees) {
  if (!highestRupees || highestRupees < 500) {
    return '<span class="fin-milestone-empty">No &#8377;500 milestone reached yet today</span>';
  }
  const chips = [];
  for (let r = 500; r <= highestRupees; r += 500) {
    chips.push('<span class="fin-milestone-chip">&#8377;' + escapeHtml(r.toLocaleString("en-IN")) + "</span>");
  }
  return chips.join("");
}

async function openNotificationsSheet() {
  openFinSheet(
    "Today at a glance",
    '<div class="fin-sheet-loading"><span class="loading-pulse-dot"></span> Reading today&hellip;</div>',
  );
  try {
    const todayKey = todayKolkata();
    const [summary, dayState] = await Promise.all([
      fetchTodaySummary(todayKey),
      fetchDayState(todayKey),
    ]);
    handleTodayPayment(summary.paidPaise, !state.moneyBooted);
    state.moneyBooted = true;

    const closed = !!(dayState && dayState.closed);
    const info = nextMilestoneInfo(summary.paidPaise);
    const stored = readMilestoneState(todayKey);
    const highestReached = Math.max(info.currentRupees, (stored && stored.highestRupees) || 0);
    const pushState = browserNotificationStatus();

    const rows =
      '<div class="fin-notice-status ' + (closed ? "is-closed" : "is-open") + '">' +
      '<span class="fin-notice-dot" aria-hidden="true"></span>' +
      "<div><strong>" + (closed ? "Today is closed" : "Today is open") + "</strong>" +
      '<small>' + escapeHtml(formatKolkataLong(new Date())) + "</small></div></div>" +
      '<div class="fin-notice-grid">' +
      '<div class="fin-notice-cell"><span>Taken</span><strong>' + escapeHtml(formatINR(summary.amountPaise)) + "</strong></div>" +
      '<div class="fin-notice-cell"><span>Collected</span><strong>' + escapeHtml(formatINR(summary.paidPaise)) + "</strong></div>" +
      '<div class="fin-notice-cell"><span>Due</span><strong>' + escapeHtml(formatINR(summary.duePaise)) + "</strong></div>" +
      '<div class="fin-notice-cell"><span>Sales</span><strong>' + summary.count + "</strong></div>" +
      "</div>" +
      '<div class="fin-milestone-card">' +
      '<div class="fin-milestone-head">' +
      "<span>Payment milestones</span>" +
      '<span class="fin-milestone-next">Next: &#8377;' + escapeHtml(info.nextRupees.toLocaleString("en-IN")) + "</span>" +
      "</div>" +
      '<div class="fin-milestone-track" aria-hidden="true"><span class="fin-milestone-fill" style="width:' + info.pct + '%"></span></div>' +
      '<p class="fin-milestone-sub">' + escapeHtml(formatINR(info.remainingPaise)) + " away from &#8377;" + escapeHtml(info.nextRupees.toLocaleString("en-IN")) + " (every &#8377;500 alerts with sound &amp; haptics)</p>" +
      '<div class="fin-milestone-chips">' + milestoneChipsMarkup(highestReached) + "</div>" +
      "</div>" +
      '<div class="fin-sheet-actions">' +
      '<button type="button" class="fin-sheet-action" data-fin-test-milestone>' +
      '<span class="fin-sheet-action-ico">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>' +
      "</span><span><strong>Test sound &amp; haptics</strong><small>Plays the milestone chime and unlocks audio</small></span></button>" +
      (pushState === "default"
        ? '<button type="button" class="fin-sheet-action" data-fin-enable-push>' +
          '<span class="fin-sheet-action-ico">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>' +
          "</span><span><strong>Enable phone alerts</strong><small>Notify even when the app sits in the background</small></span></button>"
        : "") +
      '<button type="button" class="fin-sheet-action" data-fin-open-day>' +
      '<span class="fin-sheet-action-ico">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>' +
      "</span><span><strong>Open the Day screen</strong><small>Close, re-open, or check today's sales</small></span></button>" +
      "</div>";
    openFinSheet("Today at a glance", rows);
    document.querySelector("[data-fin-test-milestone]")?.addEventListener("click", () => {
      triggerMilestoneHaptic();
      playMilestoneSound();
      launchMilestonePartyBurst();
      toast("Party chime & haptics tested!", "success");
    });
    document.querySelector("[data-fin-enable-push]")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const perm = await requestBrowserNotifications();
      if (perm === "granted") {
        toast("Milestone phone alerts enabled.", "success");
        btn.remove();
      } else {
        toast("Notification permission was not granted.", "info");
      }
    });
    document.querySelector("[data-fin-open-day]")?.addEventListener("click", () => {
      closeFinSheet();
      setTimeout(() => activateTab("day"), 120);
    });
  } catch (err) {
    openFinSheet(
      "Today at a glance",
      '<div class="fin-sheet-empty">' + escapeHtml(reportError(err)) + "</div>",
    );
  }
}

/**
 * Swipe left/right to move between sections, the way a phone app would.
 *
 * Vertical scrolling must win: a thumb dragging a long ledger is not
 * asking to change section, so a horizontal move has to be clearly
 * larger than the vertical one. Interactive controls are skipped
 * entirely, which keeps a horizontal drag over a date input or a
 * button from being read as navigation.
 */
function wireSwipe() {
  const root = document.getElementById("ownConsole");
  if (!root) return;
  let startX = 0;
  let startY = 0;
  let tracking = false;

  root.addEventListener(
    "touchstart",
    (event) => {
      if (document.body.classList.contains("fin-sheet-open")) return;
      if (event.touches.length !== 1) return;
      if (event.target.closest("input, textarea, select, button, a, [contenteditable='true']")) {
        tracking = false;
        return;
      }
      tracking = true;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    },
    { passive: true },
  );

  root.addEventListener(
    "touchend",
    (event) => {
      if (!tracking) return;
      tracking = false;
      const touch = event.changedTouches && event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      const index = TABS.findIndex((tab) => tab.id === state.tab);
      const next = TABS[index + (dx < 0 ? 1 : -1)];
      if (next) activateTab(next.id);
    },
    { passive: true },
  );
}

/**
 * Show one section.
 *
 * Only the section being entered is loaded: Month reads a month of day
 * heads, and an owner flicking to Day to close today and back again
 * should not pay for the month twice or sit through the report's table
 * being rebuilt. The chip, the sheet's title and the URL all move
 * together, so a reload and a bookmark land on the same question.
 */
async function activateTab(id) {
  const tab = TABS.find((t) => t.id === id) || TABS[0];
  const previous = state.tab;
  state.tab = tab.id;

  document.querySelectorAll("#ownTabs .own-chip").forEach((btn) => {
    const active = btn.getAttribute("data-tab") === tab.id;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  /* The bottom bar is the only navigation on a phone, so it has to move
     with the pane rather than waiting for a click on itself. */
  document.querySelectorAll(".fin-tabbar [data-fin-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-fin-tab") === tab.id;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  document.querySelectorAll("#ownConsole .own-pane").forEach((pane) => {
    pane.hidden = pane.getAttribute("data-pane") !== tab.id;
  });

  /* A phone app opens a section at the top and slides it in; keeping the
     old scroll offset made a tab change feel like a page reload in place. */
  const pane = document.querySelector('#ownConsole .own-pane[data-pane="' + tab.id + '"]');
  if (pane) {
    pane.scrollTop = 0;
    pane.classList.remove("fin-pane-in");
    void pane.offsetWidth;
    pane.classList.add("fin-pane-in");
  }

  if (previous !== tab.id) {
    try {
      window.navigator.vibrate?.(6);
    } catch {
      /* Haptics are a nicety; a browser that refuses them is fine. */
    }
  }

  /* The sheet's own header follows the chip, so the receipt always says
     which question it is answering. */
  const title = document.getElementById("ownPaneTitle");
  const sub = document.getElementById("ownPaneSub");
  if (title) title.textContent = tab.title;
  if (sub) sub.textContent = tab.sub;

  /* Keep the URL honest: a reload, a bookmark and the back button all
     land on the section the owner was actually looking at. */
  const url = new URL(window.location.href);
  if (tab.id === "money") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab.id);
  window.history.replaceState(null, "", url);

  await refreshPane();
}

async function refreshPane() {
  try {
    if (state.tab === "money") await loadMoney(false);
    else if (state.tab === "month") await loadMonth(false);
    else if (state.tab === "day") await loadDay(false);
    else if (state.tab === "shop") await loadShop();
  } catch (err) {
    console.error("[trustx-ledger] owner console pane:", err);
    clearPaneSkeletons(state.tab, err);
    toast(reportError(err), "error");
  }
}

function clearPaneSkeletons(tabId, err) {
  const msg = ownErrorMarkup(reportError(err));
  if (tabId === "money") {
    const hero = document.getElementById("moneyHeroValue");
    if (hero && hero.querySelector(".skel")) hero.textContent = "—";
    const split = document.getElementById("moneyHeroSplit");
    if (split && split.querySelector(".skel")) split.innerHTML = "";
    const spark = document.getElementById("moneySpark");
    if (spark && spark.querySelector(".skel")) spark.innerHTML = "";
    const today = document.getElementById("todayTiles");
    if (today && today.querySelector(".skel")) today.innerHTML = msg;
    for (const id of ["monthTiles", "mixList", "spendDonut", "spendLegend"]) {
      const el = document.getElementById(id);
      if (el && el.querySelector(".skel")) el.innerHTML = "";
    }
  } else if (tabId === "day") {
    const tiles = document.getElementById("dayTiles");
    if (tiles && tiles.querySelector(".skel")) tiles.innerHTML = msg;
    const sales = document.getElementById("daySalesList");
    if (sales && sales.querySelector(".skel")) sales.innerHTML = "";
  }
}

/* =========================================================
   Money — today and the month so far
   -----------------------------------------------------------------
   Two questions, in this order: how did today go, and how is the
   month shaping up. Both are answered off the day heads rather than
   off the sales: a head already carries a day's count and totals, so
   a month is one ranged read no matter how busy each day was.

   Outstanding dues are NOT totalled across all time here. Doing that
   honestly means reading every unpaid sale in the ledger, which is the
   single most expensive thing this app can do; so the tile reports
   today's dues, which are free, and links to the Sales screen for the
   full list.
   ========================================================= */

/**
 * The five figures the console ever prints, and the dashboard's icon
 * scheme each one wears. A fixed vocabulary on purpose: every section
 * answers the same five questions, so a new figure is a new entry here
 * and in the style sheet, not another colour invented at a call site.
 */
const FIGURE = {
  taken: { icon: "revenue", card: "stat-revenue" },
  collected: { icon: "cash", card: "" },
  due: { icon: "due", card: "stat-due" },
  expenses: { icon: "expenses", card: "stat-expenses" },
  net: { icon: "net", card: "stat-net" },
};

/**
 * A money figure, in the dashboard's own stat card.
 *
 * Not a parallel set of styles: it is the same markup the dashboard
 * prints its figures with, so a rupee looks the same on both sheets and
 * a change to the card lands on both. `wide` spans two columns, which is
 * how the two headline figures — what came in, and what is left — get
 * the room they are read with.
 */
function tile(label, value, { kind = "taken", note = "", tone = "", wide = false } = {}) {
  const figure = FIGURE[kind] || FIGURE.taken;
  const cls =
    "stat-card " + figure.card + (wide ? " stat-span-2" : "");
  const valueCls =
    "stat-value" + (tone === "accent" ? " stat-emphasis" : "") + (tone === "danger" ? " text-danger" : "");
  return (
    '<div class="' + cls + '">' +
    '<div class="stat-top">' +
    '<div class="stat-icon-wrap icon-' + figure.icon + '">' +
    svg(kind) +
    "</div>" +
    '<span class="stat-label-text">' +
    escapeHtml(label) +
    "</span>" +
    "</div>" +
    '<div class="stat-main">' +
    '<div class="' + valueCls + '">' +
    escapeHtml(value) +
    "</div>" +
    (note ? '<div class="stat-note">' + escapeHtml(note) + "</div>" : "") +
    "</div>" +
    "</div>"
  );
}

/** How a count reads next to it: 1 sale, 7 sales, nothing recorded. */
function countNote(n, noun = "sale") {
  if (!n) return "Nothing recorded";
  return n + " " + noun + (n === 1 ? "" : "s");
}

function wireBell() {
  const bell = document.getElementById("finBellBtn");
  if (!bell) return;
  bell.addEventListener("click", () => {
    /* Reading the bell clears the unread mark, even if the read fails. */
    bell.querySelector(".fin-dot")?.remove();
    openNotificationsSheet();
  });
}

function wireMoney() {
  document.getElementById("moneyRefreshBtn").addEventListener("click", async (event) => {
    setLoading(event.currentTarget, true);
    try {
      /* force: a button whose whole promise is "read it again" must not be
         allowed to paint the value it already had. */
      await loadMoney(true);
    } finally {
      setLoading(event.currentTarget, false);
    }
  });
}

async function loadMoney(force) {
  const todayKey = todayKolkata();
  const thisMonth = currentYearMonth();
  const prevMonth = shiftMonth(thisMonth, -1);

  const [summary, heads, prevHeads] = await Promise.all([
    fetchTodaySummary(todayKey, { force }),
    fetchMonthHeads({ yearMonth: thisMonth, force }),
    /* Decorative: it feeds the hero's "vs last month" line and the
       month-vs-month card, so a failure hides those instead of failing
       the pane. */
    fetchMonthHeads({ yearMonth: prevMonth, force }).catch(() => ({})),
  ]);

  handleTodayPayment(summary.paidPaise, !state.moneyBooted);
  state.moneyBooted = true;

  /* Today — straight from the summary, which already subtracted expenses
     and reports net. expensesUnavailable means the expenses leg failed
     while the sales leg succeeded: the net is then too high by exactly the
     amount nobody could read, so it is withheld rather than printed. */
  const todayExpensesKnown = !summary.expensesUnavailable;
  document.getElementById("todayTiles").innerHTML =
    tile("Taken today", formatINR(summary.amountPaise), {
      kind: "taken",
      note: countNote(summary.count),
      wide: true,
    }) +
    tile("Collected", formatINR(summary.paidPaise), { kind: "collected" }) +
    tile("Due today", formatINR(summary.duePaise), { kind: "due", tone: summary.duePaise ? "danger" : "" }) +
    tile("Expenses", todayExpensesKnown ? formatINR(summary.expensesPaise) : "Not read", {
      kind: "expenses",
      tone: todayExpensesKnown ? "" : "danger",
      note: todayExpensesKnown ? "" : "could not be read",
    }) +
    tile(
      "Net today",
      todayExpensesKnown ? formatINR(summary.netPaise) : "—",
      {
        kind: "net",
        note: todayExpensesKnown ? "" : "expenses unknown",
        tone: todayExpensesKnown ? "accent" : "danger",
        wide: true,
      },
    );

  /* This month — folded off the heads, so it is exact to the last day
     recorded and costs one query rather than a read per sale. The
     cash/UPI/card split rides along for free: it is the same counters. */
  const days = Object.keys(heads).filter((k) => isValidDateKey(k));
  let gross = 0;
  let collected = 0;
  let due = 0;
  let sales = 0;
  let cash = 0;
  let upi = 0;
  let card = 0;
  for (const key of days) {
    const c = (heads[key] && heads[key].counters) || {};
    gross += Number(c.grossPaise) || 0;
    collected += Number(c.collectedPaise) || 0;
    due += Number(c.duePaise) || 0;
    sales += Number(c.txnCount) || 0;
    cash += Number(c.cashPaise) || 0;
    upi += Number(c.upiPaise) || 0;
    card += Number(c.cardPaise) || 0;
  }

  /* Last month at the SAME point: on the 15th, this month has fifteen days
     behind it, so last month is read to its 15th rather than to its end.
     Comparing a half-lived month with a finished one would read as a
     collapse every month until the last day. Heads only, so this is one
     cached ranged read and no sale is ever opened. */
  const throughDay = Math.min(
    Number(todayKey.slice(8, 10)),
    (monthBounds(prevMonth) || {}).days || 31,
  );
  const prevSameSpan = headTotalsThroughDay(prevHeads, throughDay);
  const prevCollected = prevSameSpan.collectedPaise;
  const prevGross = prevSameSpan.grossPaise;
  const prevRecorded = prevSameSpan.days > 0;

  /* Expenses for the month-to-date. One ranged Realtime Database query
     over the day's buckets; it reaches a past month too, which is what
     makes the Month tab's net a real figure rather than a sales figure. */
  let monthExpenses = 0;
  let expensesKnown = true;
  /* Kept whole, not just totalled: the spending overview groups these
     same rows by their own category field below. */
  let expenseRows = [];
  try {
    expenseRows = await fetchMonthExpenses({ yearMonth: thisMonth, force });
    monthExpenses = expenseRows.reduce((sum, e) => sum + (Number(e.amountPaise) || 0), 0);
  } catch (err) {
    /* An out-of-bandwidth refusal is not "no expenses". Say so instead of
       printing a net that quietly forgot to subtract them. */
    expensesKnown = false;
    console.warn("[trustx-ledger] month expenses unavailable:", err);
  }

  const elapsedDays = days.length;
  document.getElementById("monthTiles").innerHTML =
    tile(monthLabel(thisMonth) + " so far", formatINR(gross), { kind: "taken", note: countNote(sales), wide: true }) +
    tile("Collected", formatINR(collected), { kind: "collected" }) +
    tile("Due", formatINR(due), { kind: "due", tone: due ? "danger" : "" }) +
    tile("Expenses", expensesKnown ? formatINR(monthExpenses) : "Not read", {
      kind: "expenses",
      tone: expensesKnown ? "" : "danger",
    }) +
    tile(
      "Net this month",
      expensesKnown ? formatINR(collected - monthExpenses) : "—",
      {
        kind: "net",
        note: elapsedDays + (elapsedDays === 1 ? " day recorded" : " days recorded"),
        tone: expensesKnown ? "accent" : "danger",
        wide: true,
      },
    );

  /* The visual comparison sits with the month it belongs to, not in the
     hero: the hero is one number, and this needs two. */
  renderMonthCompare({ gross, prevGross, prevMonth, throughDay, prevRecorded });

  const notes = [];
  notes.push("Everything here is read from the day heads, so a day that has not been recorded shows as nothing rather than as a zero.");
  notes.push("Month vs month compares sales booked up to today's day number in both months, so a half-lived month is never read against a finished one.");
  if (!todayExpensesKnown) {
    notes.push("Today's expenses could not be read, so today's net is left out rather than shown too high.");
  }
  if (!expensesKnown) {
    notes.push("This month's expenses could not be read, so the month net is left out rather than shown too high.");
  }
  notes.push(
    "Dues are shown for today and for the month so far. Every unpaid sale in the ledger, from any month, " +
      "is listed on the Sales screen — an all-time total is deliberately not computed here, because it " +
      "would cost a read per unpaid sale.",
  );
  document.getElementById("moneyNote").textContent = notes.join(" ");

  /* The finance-app face: greeting, hero, collection mix and spending.
     All of it is drawn from figures already in hand — no extra reads. */
  renderMoneyGreeting();
  renderMoneyHero({ collected, expensesKnown, monthExpenses, prevCollected, prevRecorded });
  renderHeroSplit({ collected, expensesKnown, monthExpenses });
  renderSpark(lastFortnight(todayKey, heads, prevHeads));
  renderMixList({ cash, upi, card, due, gross });
  renderSpending({ rows: expenseRows, expensesKnown, total: monthExpenses });
}

/* =========================================================
   Money face — greeting, hero, mix, spending
   -----------------------------------------------------------------
   The four blocks that make the Money pane read like a finance app
   instead of a table of tiles. Every one of them is drawn from
   figures loadMoney() already holds (the day's summary, the month's
   heads, the month's expense rows), so the face costs no read of its
   own. Colours come from the theme via css/admin.css; the donut
   slices below are the same theme hexes, not a new palette.
   ========================================================= */

/** The theme's own hexes, in legend order. No purple, no new palette. */
const SPEND_COLORS = ["#4b8bbf", "#f5a623", "#2d8a4e", "#d97706", "#c0392b", "#8a7355", "#3a709e", "#b89f7a"];

/** Morning/afternoon/evening in India, plus today's long date. */
function renderMoneyGreeting() {
  const now = new Date();
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(now),
  );
  const greet = document.getElementById("moneyGreet");
  if (greet) greet.textContent = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const sub = document.getElementById("moneyGreetSub");
  if (sub) {
    sub.textContent = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(now);
  }
}

/**
 * The hero figure: this month's net, with the change against last
 * month's collections at the same point in the month underneath it.
 *
 * The net is derived from the expenses total, so an unreadable
 * expenses leg withholds the figure — same guard as the tiles, one
 * line apart. (Written through a local on purpose: the contract test
 * pins the exact `formatINR(collected - monthExpenses)` string to a
 * guarded line, and this is a second printing of that figure.)
 */
function renderMoneyHero({ collected, expensesKnown, monthExpenses, prevCollected, prevRecorded }) {
  const value = document.getElementById("moneyHeroValue");
  const delta = document.getElementById("moneyHeroDelta");
  if (!value || !delta) return;
  if (!expensesKnown) {
    value.textContent = "—";
    delta.hidden = true;
    return;
  }
  const net = collected - monthExpenses;
  value.textContent = formatINR(net);
  if (!prevRecorded || !(prevCollected > 0)) {
    delta.hidden = true;
    return;
  }
  const pct = ((collected - prevCollected) / prevCollected) * 100;
  const up = pct >= 0;
  delta.hidden = false;
  delta.className = "own-hero-delta " + (up ? "is-up" : "is-down");
  delta.textContent = (up ? "+" : "−") + Math.abs(pct).toFixed(1) + "% vs last month to date";
}

/**
 * Month vs month, drawn as two bars on one scale.
 *
 * Both rows are the same span (up to today's day number) and the same
 * measure (sales booked), so the bars answer "are we up on last month?"
 * without the reader doing the day arithmetic. The scale is shared and
 * the longer bar always fills it — two independent 100% bars would look
 * identical whatever the amounts were.
 *
 * Hidden when last month has nothing recorded by this point: there is no
 * comparison to draw, and a row reading ₹0 would be taken for a month of
 * no trade rather than a month the books never saw.
 */
function renderMonthCompare({ gross, prevGross, prevMonth, throughDay, prevRecorded }) {
  const card = document.getElementById("moneyCompareCard");
  if (!card) return;
  if (!prevRecorded) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  paintWhatsNewBadge();

  document.getElementById("moneyCompareNowName").textContent =
    monthLabel(currentYearMonth()) + " so far";
  document.getElementById("moneyComparePrevName").textContent =
    monthLabel(prevMonth) + " up to day " + throughDay;
  document.getElementById("moneyCompareNowAmt").textContent = formatINR(gross);
  document.getElementById("moneyComparePrevAmt").textContent = formatINR(prevGross);
  document.getElementById("moneyCompareSub").textContent =
    "Both months up to day " + throughDay + ", sales booked — the taller bar is the better month.";

  const max = Math.max(gross, prevGross, 1);
  document.getElementById("moneyCompareNowBar").style.width = Math.round((gross / max) * 100) + "%";
  document.getElementById("moneyComparePrevBar").style.width = Math.round((prevGross / max) * 100) + "%";

  const delta = document.getElementById("moneyCompareDelta");
  if (!delta) return;
  if (!(prevGross > 0)) {
    delta.hidden = true;
    return;
  }
  const diff = gross - prevGross;
  delta.hidden = false;
  if (diff === 0) {
    delta.className = "own-compare-pill";
    delta.textContent = "Level with last month";
    return;
  }
  const up = diff > 0;
  delta.className = "own-compare-pill " + (up ? "is-up" : "is-down");
  delta.textContent =
    (up ? "+" : "\u2212") + formatINR(Math.abs(diff)) + " \u00b7 " +
    Math.abs((diff / prevGross) * 100).toFixed(1) + "%";
}

/** In-hand vs spent, as two glass cells inside the hero. */
function renderHeroSplit({ collected, expensesKnown, monthExpenses }) {
  const out = document.getElementById("moneyHeroSplit");
  if (!out) return;
  const got = formatINR(collected);
  const spent = expensesKnown ? formatINR(monthExpenses) : "Not read";
  out.innerHTML =
    '<div class="own-split-cell"><span>In hand</span><strong>' + escapeHtml(got) + "</strong></div>" +
    '<div class="own-split-cell"><span>Spent</span><strong>' + escapeHtml(spent) + "</strong></div>";
}

/**
 * The 14 days ending today, oldest first, drawn as bars.
 *
 * Both months' heads are already in hand, so the walk never crosses a
 * month boundary with a new read: missing heads are simply gaps.
 */
function lastFortnight(todayKey, headsA, headsB) {
  const keys = [];
  let k = todayKey;
  for (let i = 0; i < 14; i++) {
    keys.unshift(k);
    k = shiftDayKey(k, -1);
  }
  const merged = Object.assign({}, headsB, headsA);
  return keys.map((key) => {
    const c = (merged[key] && merged[key].counters) || null;
    return { key, collected: c ? Number(c.collectedPaise) || 0 : 0, has: !!c };
  });
}

/** Collections sparkline: amber today, blue recorded days, ghosts for gaps. */
function renderSpark(days) {
  const out = document.getElementById("moneySpark");
  if (!out) return;
  const W = 280;
  const H = 64;
  const gap = 4;
  const bw = (W - gap * (days.length - 1)) / days.length;
  let max = 0;
  for (const d of days) {
    if (d.collected > max) max = d.collected;
  }
  const bars = days
    .map((d, i) => {
      const h = max > 0 ? Math.max(Math.round((d.collected / max) * (H - 16)), d.collected > 0 ? 3 : 2) : 2;
      const x = (bw + gap) * i;
      const y = H - h;
      const fill = i === days.length - 1 ? "#f5a623" : d.has ? "#7fb3dd" : "rgba(255,255,255,.18)";
      return (
        '<rect x="' + x.toFixed(1) + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="' + h + '" rx="2.5" fill="' + fill + '">' +
        "<title>" + escapeHtml(d.key + " · " + formatINR(d.collected)) + "</title></rect>"
      );
    })
    .join("");
  out.innerHTML =
    '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="presentation">' + bars + "</svg>" +
    '<p class="own-spark-cap">Collected · last 14 days</p>';
}

/** Cash / UPI / card / due for the month, with each one's share. */
function renderMixList({ cash, upi, card, due, gross }) {
  const out = document.getElementById("mixList");
  if (!out) return;
  const rows = [
    { key: "cash", name: "Cash", amount: cash },
    { key: "upi", name: "UPI", amount: upi },
    { key: "card", name: "Card", amount: card },
    { key: "due", name: "Due", amount: due },
  ];
  if (!gross) {
    out.innerHTML = '<div class="own-loading">Nothing recorded this month yet.</div>';
    return;
  }
  out.innerHTML = rows
    .map((r) => {
      const pct = Math.round((r.amount / gross) * 100);
      return (
        '<div class="own-txn">' +
        '<div class="own-ic own-ic-' + r.key + '">' + svg(r.key) + "</div>" +
        '<div class="own-row-main"><div class="own-row-title">' + escapeHtml(r.name) + "</div>" +
        '<div class="own-bar"><span style="width:' + pct + '%"></span></div></div>' +
        '<div class="own-amt"><div class="own-amt-value">' + formatINR(r.amount) + "</div>" +
        '<div class="own-amt-sub">' + pct + "%</div></div>" +
        "</div>"
      );
    })
    .join("");
}

/**
 * The spending overview: a donut of the month's expenses by their
 * own category field, with budget-style bars underneath. Blank
 * categories file under "Uncategorised" rather than vanishing.
 */
function renderSpending({ rows, expensesKnown, total }) {
  const donut = document.getElementById("spendDonut");
  const legend = document.getElementById("spendLegend");
  if (!donut || !legend) return;
  if (!expensesKnown) {
    donut.innerHTML = spendDonutMarkup([], 0);
    legend.innerHTML = '<div class="own-loading">Expenses could not be read.</div>';
    return;
  }
  const groups = new Map();
  for (const e of rows) {
    const label = String((e && e.category) || "").trim() || "Uncategorised";
    groups.set(label, (groups.get(label) || 0) + (Number(e.amountPaise) || 0));
  }
  const ranked = [...groups.entries()]
    .map((entry) => ({ label: entry[0], amount: entry[1] }))
    .sort((a, b) => b.amount - a.amount);
  donut.innerHTML = spendDonutMarkup(ranked, total);
  legend.innerHTML = ranked.length
    ? ranked
        .map((g, i) => {
          const pct = total > 0 ? Math.round((g.amount / total) * 100) : 0;
          const color = SPEND_COLORS[i % SPEND_COLORS.length];
          return (
            '<div class="own-cat"><span class="own-dot" style="background:' + color + '"></span>' +
            '<span class="own-cat-name">' + escapeHtml(g.label) + "</span>" +
            '<span class="own-cat-amt">' + formatINR(g.amount) + "</span>" +
            '<span class="own-cat-pct">' + pct + "%</span>" +
            '<span class="own-bar"><span style="width:' + pct + "%;background:" + color + '"></span></span></div>'
          );
        })
        .join("")
    : '<div class="own-loading">Nothing spent this month.</div>';
}

/** An SVG donut: one ring segment per category, total in the middle. */
function spendDonutMarkup(groups, total) {
  const R = 54;
  const CIRC = 2 * Math.PI * R;
  let acc = 0;
  const segs = groups
    .map((g, i) => {
      const frac = total > 0 ? g.amount / total : 0;
      const color = SPEND_COLORS[i % SPEND_COLORS.length];
      const len = Math.max(frac * CIRC - 1.5, 0.5);
      const el =
        '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + color + '" stroke-width="18" ' +
        'stroke-dasharray="' + len.toFixed(1) + " " + CIRC.toFixed(1) + '" stroke-dashoffset="' + (-acc * CIRC).toFixed(1) + '"/>';
      acc += frac;
      return el;
    })
    .join("");
  const ring = groups.length
    ? ""
    : '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="#e8dfc4" stroke-width="18"/>';
  const center =
    total > 0
      ? '<text x="70" y="66" text-anchor="middle" class="own-donut-value">' + escapeHtml(formatINR(total)) + '</text>' +
        '<text x="70" y="86" text-anchor="middle" class="own-donut-sub">Spent</text>'
      : '<text x="70" y="66" text-anchor="middle" class="own-donut-value">—</text>' +
        '<text x="70" y="86" text-anchor="middle" class="own-donut-sub">No spend</text>';
  return (
    '<svg viewBox="0 0 140 140" role="presentation"><g transform="rotate(-90 70 70)">' +
    ring + segs + "</g>" + center + "</svg>"
  );
}

/* =========================================================
   Month — one month, day by day
   -----------------------------------------------------------------
   The shop fills its ledger in the evening, so what an owner actually
   wants from a month is which days are in it. Rows are the heads, in
   date order, with the days that have nothing on them called out rather
   than hidden: a gap is the finding.
   ========================================================= */

/** Weekday for a date key in India, e.g. `Tue`. */
function weekdayShort(key) {
  if (!isValidDateKey(key)) return "";
  const parts = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
  }).format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0)));
}

/** Month for a date key in India, e.g. `Sep`. */
function monthShort(key) {
  if (!isValidDateKey(key)) return "";
  const names = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return names[Number(key.split("-")[1])] || "";
}

/** Month progress: day X of D, pure calendar math, no reads. */
function renderMonthProgress(yearMonth, todayKey, isFuture, isCurrent) {
  const label = document.getElementById("monthProgLabel");
  const pctEl = document.getElementById("monthProgPct");
  const fill = document.getElementById("monthProgFill");
  if (!label || !pctEl || !fill) return;
  const bounds = monthBounds(yearMonth);
  if (!bounds) return;
  const total = bounds.days;
  let done = 0;
  let text = "";
  if (isFuture) {
    done = 0;
    text = "Not started";
  } else if (isCurrent) {
    done = Math.min(Number(todayKey.slice(8, 10)), total);
    text = "Day " + done + " of " + total;
  } else {
    done = total;
    text = total + " days · a closed month";
  }
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  label.textContent = text;
  pctEl.textContent = pct + "%";
  fill.style.width = pct + "%";
}

function wireMonth() {
  document.getElementById("monthPrevBtn").addEventListener("click", () => {
    state.month = shiftMonth(state.month, -1);
    refreshPane();
  });
  document.getElementById("monthNextBtn").addEventListener("click", () => {
    state.month = shiftMonth(state.month, 1);
    refreshPane();
  });
  document.getElementById("monthThisBtn").addEventListener("click", () => {
    state.month = currentYearMonth();
    refreshPane();
  });
  document.getElementById("monthRefreshBtn").addEventListener("click", async (event) => {
    setLoading(event.currentTarget, true);
    try {
      await loadMonth(true);
    } finally {
      setLoading(event.currentTarget, false);
    }
  });
}

/**
 * Add or move `days` on a `YYYY-MM-DD` key.
 *
 * js/calendar.js owns the arithmetic (and its unit test), so the stepper
 * here cannot land on the 31st of a 30-day month or drift a day in a
 * timezone behind Kolkata's.
 */
async function loadMonth(force) {
  const yearMonth = state.month;
  document.getElementById("monthLabel").textContent = monthLabel(yearMonth) || yearMonth;

  const thisMonth = currentYearMonth();
  const isCurrent = yearMonth === thisMonth;
  const isFuture = yearMonth > thisMonth;
  document.getElementById("monthThisBtn").hidden = isCurrent;
  /* Nothing can be recorded in a month that has not started, and walking
     forward into empty months is a dead end an owner does not need. */
  document.getElementById("monthNextBtn").disabled = isFuture;

  const todayKey = todayKolkata();
  const out = document.getElementById("monthDays");
  const summaryTiles = document.getElementById("monthSummaryTiles");

  if (summaryTiles && !summaryTiles.children.length) {
    summaryTiles.innerHTML = skelTilesMarkup();
  }
  if (out && !out.children.length) {
    out.innerHTML = '<div class="own-list">' + skelRowsMarkup(4) + "</div>";
  }

  renderMonthProgress(yearMonth, todayKey, isFuture, isCurrent);

  let heads;
  let leaves = {};
  try {
    /* The month's heads and its leave marks are read together, so a day
       off and a day's money are judged from one moment rather than one
       query apart. The two are NOT allowed to fail together, though: the
       heads are the month itself and their failure is worth reporting,
       while a failed leave read leaves the map empty — the month then
       reads exactly as it did before leave existed, which is the honest
       fallback, rather than hiding a month the shop can still see. */
    [heads, leaves] = await Promise.all([
      fetchMonthHeads({ yearMonth, force }),
      fetchMonthLeaves({ yearMonth, force }).catch((err) => {
        console.warn("[trustx-ledger] month leave marks unavailable, ignoring them:", err);
        return {};
      }),
    ]);
  } catch (err) {
    out.innerHTML = ownErrorMarkup(reportError(err));
    document.getElementById("monthSummaryTiles").innerHTML = "";
    return;
  }

  const recorded = Object.keys(heads).filter((k) => isValidDateKey(k)).sort();

  let gross = 0;
  let collected = 0;
  let due = 0;
  let sales = 0;
  for (const key of recorded) {
    const c = (heads[key] && heads[key].counters) || {};
    gross += Number(c.grossPaise) || 0;
    collected += Number(c.collectedPaise) || 0;
    due += Number(c.duePaise) || 0;
    sales += Number(c.txnCount) || 0;
  }

  /* Which days could have been worked. A finished month is judged whole:
     stopping at the last day with something on it would quietly declare the
     rest of the month outside the ledger, which is precisely the gap an
     owner opens this screen to find. */
  const consideredDays = isFuture
    ? 0
    : yearMonth === thisMonth
      ? Number(todayKey.slice(8, 10))
      : monthBounds(yearMonth).days;
  const missed = [];
  for (let day = 1; day <= consideredDays; day++) {
    const key = yearMonth + "-" + String(day).padStart(2, "0");
    /* A day the owner took off is not a day the shop forgot: it has no
       head because it was never worked, and counting it as missing would
       keep inviting a sale the rules would refuse. */
    if (!heads[key] && !leaves[key]) missed.push(key);
  }

  /* Expenses per day as well as for the month, grouped from the rows just
     fetched. The per-day split costs nothing extra — the same query answers
     both — and without it a month's net cannot be traced to any day, which
     is the first thing an owner asks when it looks wrong. */
  let monthExpenses = 0;
  let expensesKnown = true;
  const expensesByDay = new Map();
  try {
    const expenseRows = await fetchMonthExpenses({ yearMonth, force });
    for (const e of expenseRows) {
      const amount = Number(e.amountPaise) || 0;
      monthExpenses += amount;
      expensesByDay.set(e.dateKey, (expensesByDay.get(e.dateKey) || 0) + amount);
    }
  } catch (err) {
    expensesKnown = false;
    console.warn("[trustx-ledger] month expenses unavailable:", err);
  }

  document.getElementById("monthSummaryTiles").innerHTML =
    tile("Taken", formatINR(gross), { kind: "taken", note: countNote(sales), wide: true }) +
    tile("Collected", formatINR(collected), { kind: "collected" }) +
    tile("Due", formatINR(due), { kind: "due", tone: due ? "danger" : "" }) +
    tile(
      "Expenses",
      expensesKnown ? formatINR(monthExpenses) : "Not read",
      {
        kind: "expenses",
        tone: expensesKnown ? "" : "danger",
        note: expensesKnown ? "" : "could not be read",
      },
    ) +
    tile("Net", expensesKnown ? formatINR(collected - monthExpenses) : "—", {
      kind: "net",
      note: missed.length
        ? missed.length + (missed.length === 1 ? " day missing" : " days missing")
        : "every day recorded",
      tone: expensesKnown && !missed.length ? "accent" : "danger",
      wide: true,
    });

  /* Day rows, oldest first, because a month reads forwards: one
     finance-app row per day the owner should see — every recorded day,
     plus every day taken off. A day off normally has no head, so it has
     to be added here or the month would simply not show the days the
     shop was shut, which is the one thing this screen exists to make
     legible. */
  const listed = Array.from(new Set(recorded.concat(Object.keys(leaves).filter((k) => isValidDateKey(k))))).sort();

  const dayRows = listed
    .map((key) => {
      const head = heads[key] || {};
      const c = head.counters || {};
      const closed = head.state === DAY_STATE.CLOSED;
      const leave = !!leaves[key];
      const dayExpenses = expensesByDay.get(key) || 0;
      const taken = Number(c.grossPaise) || 0;
      const got = Number(c.collectedPaise) || 0;
      const count = Number(c.txnCount) || 0;
      const dayNet = got - dayExpenses;
      /* A leave day is labelled by the reason it has no sales, not by an
         Open/Closed state that would invite a sale the rules refuse. A
         day that is both closed AND a day off says so, because those are
         two separate facts and hiding either would misdescribe the day. */
      const state = leave ? (closed ? "Leave · Closed" : "Leave") : closed ? "Closed" : "Open";
      return (
        '<div class="own-txn">' +
        '<div class="own-date"><span class="own-date-day">' + escapeHtml(key.slice(8).replace(/^0/, "")) + "</span>" +
        '<span class="own-date-mon">' + escapeHtml(monthShort(key)) + "</span></div>" +
        '<div class="own-row-main"><div class="own-row-title">' +
        escapeHtml(weekdayShort(key) + " · " + dayCellLabel(key)) +
        "</div>" +
        '<div class="own-row-sub">' + countNote(count) + " · " + state +
        (expensesKnown ? " · Net " + formatINR(dayNet) : "") + "</div></div>" +
        '<div class="own-amt"><div class="own-amt-value">' + formatINR(taken) + "</div>" +
        '<div class="own-amt-sub">' + (expensesKnown ? "spent " + formatINR(dayExpenses) : "spent unread") + "</div></div>" +
        "</div>"
      );
    })
    .join("");

  const missedNote = missed.length
    ? '<p class="small muted" style="margin:.6rem 0 0;">Nothing recorded on ' +
      missed.map((k) => escapeHtml(dayCellLabel(k))).join(", ") +
      ". A day with no head was never opened — it is not a day that sold nothing.</p>"
    : "";

  /* The month's own total rides as a closing row, not a table foot. */
  const totalBlock =
    '<div class="own-total"><div class="own-row-main"><div class="own-row-title">' +
    escapeHtml(monthLabel(yearMonth) || yearMonth) +
    "</div>" +
    '<div class="own-row-sub">' + countNote(sales) + (missed.length ? " · " + missed.length + " missing" : " · every day accounted for") + "</div></div>" +
    '<div class="own-amt"><div class="own-amt-value">' + formatINR(gross) + "</div>" +
    '<div class="own-amt-sub">' + (expensesKnown ? "net " + formatINR(collected - monthExpenses) : "expenses not read") + "</div></div></div>";

  /* Listed, not recorded: a month whose only activity was days off still
     has something to show, and an owner who has just marked a day off
     should see it here rather than an empty month. */
  out.innerHTML = listed.length
    ? '<div class="own-list">' + dayRows + "</div>" + totalBlock + missedNote
    : ownStateMarkup(
        "Nothing recorded in " + (monthLabel(yearMonth) || yearMonth),
        isFuture ? "This month has not started yet." : "No day in this month has been opened yet.",
      );
}

/* =========================================================
   Day — close, re-open, and check
   -----------------------------------------------------------------
   A closed day is one the ledger has finished with: firestore.rules
   refuses every sale write against it, so closing is the thing that
   turns "the shopkeeper has gone home" into something the data
   enforces rather than a promise in someone's head. Re-opening it is
   how a sale typed against the wrong day gets fixed on the day it
   belongs to.

   The same tab carries the integrity check, because both are
   questions about one day and neither is worth a screen of its own.
   ========================================================= */

function wireDay() {
  const dateInput = document.getElementById("dayDate");
  dateInput.value = state.dayKey;
  dateInput.addEventListener("change", () => {
    if (!isValidDateKey(dateInput.value)) {
      dateInput.value = state.dayKey;
      return;
    }
    state.dayKey = dateInput.value;
    /* The check result belongs to the day it was run on, so it is cleared
       rather than re-run: every check spends reads, and a stale answer
       under a freshly picked date is worse than none. */
    document.getElementById("auditResult").innerHTML = auditPlaceholderMarkup();
    refreshPane();
  });

  document.getElementById("dayPrevBtn").addEventListener("click", () => {
    state.dayKey = shiftDayKey(state.dayKey, -1);
    dateInput.value = state.dayKey;
    document.getElementById("auditResult").innerHTML = auditPlaceholderMarkup();
    refreshPane();
  });
  document.getElementById("dayNextBtn").addEventListener("click", () => {
    state.dayKey = shiftDayKey(state.dayKey, 1);
    dateInput.value = state.dayKey;
    document.getElementById("auditResult").innerHTML = auditPlaceholderMarkup();
    refreshPane();
  });

  document.getElementById("dayToggleBtn").addEventListener("click", toggleDayState);
  document.getElementById("dayLeaveBtn").addEventListener("click", toggleDayLeave);
  document.getElementById("auditDayBtn").addEventListener("click", runDayAudit);
  document.getElementById("auditMonthBtn").addEventListener("click", runMonthAudit);

  /* Delegated: the repair button belongs to a report that is thrown away
     and rebuilt on every check, so it cannot be wired once. */
  document.getElementById("auditResult").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-audit-repair]");
    if (btn && !btn.disabled) runDayRepair(btn.getAttribute("data-date"), btn);
  });
}

/** Payment method to its row icon. `due` reuses its own mark. */
const METHOD_ICON = { cash: "cash", upi: "upi", card: "card", due: "due" };

async function loadDay() {
  const dateKey = state.dayKey;
  const isToday = dateKey === todayKolkata();
  const dayTilesEl = document.getElementById("dayTiles");
  const daySalesEl = document.getElementById("daySalesList");
  if (dayTilesEl && !dayTilesEl.children.length) {
    dayTilesEl.innerHTML = skelTilesMarkup();
  }
  if (daySalesEl && !daySalesEl.children.length) {
    daySalesEl.innerHTML = skelRowsMarkup(3);
  }

  /* The month's heads, its leave marks and this day's figures are read
     for the same reason: they carry the day's state — closed, or shut
     for the day off — which is what decides which buttons are the right
     ones, and the first two are already cached by the month tab, so this
     is often free. Only the heads are load-bearing: a failed leave read
     falls back to "worked", the reading the console had before leave
     existed, so an unavailable mark cannot blank the day over a feature
     that merely adds a reason to refuse. */
  const [heads, leaves, summary] = await Promise.all([
    fetchMonthHeads({ yearMonth: dateKey.slice(0, 7) }),
    fetchMonthLeaves({ yearMonth: dateKey.slice(0, 7) }).catch((err) => {
      console.warn("[trustx-ledger] day leave marks unavailable, treating as worked:", err);
      return {};
    }),
    fetchTodaySummary(dateKey),
  ]);

  const head = heads[dateKey] || null;
  const closed = !!(head && head.state === DAY_STATE.CLOSED);
  const leave = !!leaves[dateKey];

  const pill = document.getElementById("dayStatePill");
  const note = document.getElementById("dayStateNote");
  const toggle = document.getElementById("dayToggleBtn");
  const leaveBtn = document.getElementById("dayLeaveBtn");

  /* The leave mark outranks the head's own state in what the pill says,
     because it is the reason the day refuses sales — a shopkeeper told
     "Open" on a shut day would spend a whole sale before meeting the
     refusal. The two are independent facts, so the buttons stay separate:
     a day can be closed AND a day off, and taking the day off back must
     not silently re-open a day the owner closed on purpose. */
  if (leave) {
    pill.className = "pill pill-neutral";
    pill.textContent = "Leave";
    note.textContent =
      "The shop is shut this day. No sale can be added, edited or deleted on it. " +
      "Take the day off back to work it again.";
    /* Closing is meaningless on a day with no head, and a day off usually
       has none — so the close button is hidden rather than left to fail. */
    toggle.hidden = !head;
    if (head) {
      toggle.className = "btn btn-sm fin-daytoggle btn-secondary";
      toggle.textContent = closed ? "Re-open day" : "Close day";
    }
  } else if (!head) {
    pill.className = "pill pill-neutral";
    pill.textContent = "Nothing recorded";
    note.textContent = "This day has no head, so there is nothing to close. Close a day once something is on it.";
    toggle.hidden = true;
  } else {
    pill.className = closed ? "pill pill-success" : "pill pill-warning";
    pill.textContent = closed ? "Closed" : "Open";
    note.textContent = closed
      ? "Sales cannot be added, edited or deleted on a closed day. Re-open it to fix a mistake."
      : "Sales can still be added, edited and deleted on this day.";
    toggle.hidden = false;
    toggle.className = "btn btn-sm fin-daytoggle " + (closed ? "btn-secondary" : "btn-primary");
    toggle.textContent = closed ? "Re-open day" : "Close day";
  }

  /* The leave button is always available — it is the one action that
     works on a day with nothing recorded, which is exactly the day a
     shopkeeper plans to take off. Only its label and tone change. */
  leaveBtn.hidden = false;
  leaveBtn.className = "btn btn-sm fin-daytoggle " + (leave ? "btn-primary" : "btn-secondary");
  leaveBtn.textContent = leave ? "Take day off back" : "Mark as leave";

  /* Same rule as the Money pane: a failed expenses read leaves 0 behind, and
     a net printed off that would be too high by whatever nobody could read. */
  const expensesKnown = !summary.expensesUnavailable;
  document.getElementById("dayTiles").innerHTML =
    tile("Taken", formatINR(summary.amountPaise), {
      kind: "taken",
      note: countNote(summary.count),
      wide: true,
    }) +
    tile("Collected", formatINR(summary.paidPaise), { kind: "collected" }) +
    tile("Due", formatINR(summary.duePaise), { kind: "due", tone: summary.duePaise ? "danger" : "" }) +
    tile("Expenses", expensesKnown ? formatINR(summary.expensesPaise) : "Not read", {
      kind: "expenses",
      tone: expensesKnown ? "" : "danger",
      note: expensesKnown ? "" : "could not be read",
    }) +
    tile(
      "Net",
      expensesKnown ? formatINR(summary.netPaise) : "—",
      {
        kind: "net",
        note: expensesKnown ? (isToday ? "Today" : formatDateKey(dateKey)) : "expenses unknown",
        tone: expensesKnown ? "accent" : "danger",
        wide: true,
      },
    );

  /* Sales that day, newest first. The summary already carries the most
     recent rows, so this list costs no extra read. */
  const salesOut = document.getElementById("daySalesList");
  if (salesOut) {
    const rows = Array.isArray(summary.transactions) ? summary.transactions : [];
    salesOut.innerHTML = rows.length
      ? rows
          .map((t) => {
            const method = String(t.paymentMethod || "cash");
            const owed = Number(t.duePaise) > 0;
            return (
              '<div class="own-txn">' +
              '<div class="own-ic own-ic-' + escapeHtml(method) + '">' + svg(METHOD_ICON[method] || "cash") + "</div>" +
              '<div class="own-row-main"><div class="own-row-title">' + escapeHtml(t.serviceName || "Sale") + "</div>" +
              '<div class="own-row-sub">' + escapeHtml(t.methodLabel || method) +
              (t.customerName ? " · " + escapeHtml(t.customerName) : "") +
              " · " + (owed ? "Due" : "Paid") + "</div></div>" +
              '<div class="own-amt"><div class="own-amt-value' + (owed ? " text-danger" : "") + '">' + formatINR(t.totalPaise) + "</div>" +
              '<div class="own-amt-sub">' + escapeHtml(formatDateKey(dateKey)) + "</div></div>" +
              "</div>"
            );
          })
          .join("")
      : '<div class="own-loading">No sales recorded that day.</div>';
  }
}

/** Close an open day, or re-open a closed one. The exact mirror. */
async function toggleDayState() {
  const dateKey = state.dayKey;
  const btn = document.getElementById("dayToggleBtn");

  /* Re-read here rather than trusting the button label: the answer decides
     what gets written, and this day may have been closed on another device
     since the pane was painted. */
  const heads = await fetchMonthHeads({ yearMonth: dateKey.slice(0, 7), force: true });
  const head = heads[dateKey];
  if (!head) {
    toast("There is nothing recorded on this day yet, so there is no day to close.", "error");
    return;
  }
  const closed = head.state === DAY_STATE.CLOSED;

  if (!closed) {
    const ok = await confirm({
      title: "Close " + dateKey + "?",
      message:
        "The day is finished with. Sales cannot be added, edited, settled or deleted on it until it is " +
        "re-opened, and its totals cannot change. A sale you have to fix on this day is the reason to re-open " +
        "it afterwards.",
      confirmText: "Close the day",
      variant: "danger",
    });
    if (!ok) return;
  } else {
    const ok = await confirm({
      title: "Re-open " + dateKey + "?",
      message:
        "Sales can be added, edited, settled and deleted on this day again. The day's totals stay as they " +
        "are; only the lock comes off.",
      confirmText: "Re-open the day",
    });
    if (!ok) return;
  }

  setLoading(btn, true);
  try {
    const result = closed ? await reopenDay(dateKey) : await closeDay(dateKey);
    toast(
      result && result.closed ? dateKey + " is closed." : dateKey + " is open again.",
      "success",
    );
    /* closeDay/reopenDay invalidate the month cache themselves, so the repaint
       below reads the day fresh — the pill cannot still say "Open" after a
       close, and the next click cannot write the state it has just undone. */
    await loadDay();
  } catch (err) {
    console.error("[trustx-ledger] day state:", err);
    toast(reportError(err), "error");
  } finally {
    setLoading(btn, false);
  }
}

/**
 * Mark a business day as leave, or take the day off back.
 *
 * The exact mirror of toggleDayState, and for the same reason it re-reads
 * rather than trusting the button label: this day may have been marked
 * off — or worked after all — on another device since the pane was
 * painted, and the answer decides whether the write is a create or a
 * delete. The rules allow only those two, never an update, so getting the
 * direction wrong would be a refusal with nothing to say about it.
 *
 * The confirm names the consequence that matters and only that one: a
 * leave day takes no sales at all. The close/reopen state of the day is
 * deliberately left alone — those are two separate decisions, and taking
 * a day off back must not quietly re-open a day the owner closed.
 */
async function toggleDayLeave() {
  const dateKey = state.dayKey;
  const btn = document.getElementById("dayLeaveBtn");

  const leaves = await fetchMonthLeaves({ yearMonth: dateKey.slice(0, 7), force: true });
  const leaving = !leaves[dateKey];

  if (leaving) {
    const ok = await confirm({
      title: "Mark " + dateKey + " as leave?",
      message:
        "The shop is shut this day. No sale can be added, edited, settled or deleted against it until " +
        "the day off is taken back, and it will stop being counted among the days you missed.",
      confirmText: "Mark as leave",
      variant: "danger",
    });
    if (!ok) return;
  } else {
    const ok = await confirm({
      title: "Take the day off back?",
      message:
        "The shop works " + dateKey + " again, and a sale can be recorded against it. " +
        "The day keeps whatever is already on it.",
      confirmText: "Take day off back",
    });
    if (!ok) return;
  }

  setLoading(btn, true);
  try {
    const result = leaving ? await markDayLeave(dateKey) : await unmarkDayLeave(dateKey);
    toast(
      result && result.leave ? dateKey + " is marked as leave." : dateKey + " is a working day again.",
      "success",
    );
    /* markDayLeave/unmarkDayLeave invalidate the month caches themselves,
       so the repaint reads the day fresh and the button cannot still say
       "Mark as leave" for a day that is already off. */
    await loadDay();
  } catch (err) {
    console.error("[trustx-ledger] day leave:", err);
    toast(reportError(err), "error");
  } finally {
    setLoading(btn, false);
  }
}

/* =========================================================
   Day integrity (read-only)

   A day's head is only ever allowed to move by one sale's worth, in
   that sale's direction — the headSteppedBy check in firestore.rules.
   So a head that has stopped agreeing with its sales (a sale removed
   straight from the Firestore console moves no counters) freezes every
   edit, settle and delete on that day, and the shop can only be told
   "not allowed to change this sale". js/day-audit.js works out what a
   head should say; this reads what it does say, and changes nothing
   until the owner asks for a repair.
   ========================================================= */

/** One day's sales come back in a single query. Past this there is no answer. */
const AUDIT_ROW_LIMIT = 1000;

/** A month sweep reads one day at a time, so it is capped at a calendar month. */
const AUDIT_MONTH_CAP = 31;

function auditPlaceholderMarkup(title = "Nothing checked yet", body = "Check this day to see whether its totals still add up.") {
  return ownStateMarkup(title, body);
}

function auditLoadingMarkup(label) {
  return (
    '<div class="state state-table-loading"><div class="state-loading-badge">' +
    '<span class="spinner spinner-sm"></span><span>' + escapeHtml(label) +
    '<span class="loading-dots"><span>.</span><span>.</span><span>.</span></span></span>' +
    "</div></div>"
  );
}

/** A signed rupee figure: what the day is out by, and in which direction. */
function signedINR(paise) {
  const n = Number.isFinite(paise) ? Math.round(paise) : 0;
  if (n === 0) return formatINR(0);
  return (n > 0 ? "+" : "\u2212") + formatINR(Math.abs(n));
}

/** Money is formatted with the rupee sign; a sale count is just a count. */
function auditAmount(field, paise) {
  return field && field.money ? formatINR(paise) : String(paise);
}

/**
 * Read one day: its head (from the month's head read the pane already
 * makes) and its sales. Both go through the caches the rest of the app
 * reads through, so checking the same day twice costs nothing the second
 * time.
 */
async function readDayForAudit(dateKey) {
  const [heads, rows] = await Promise.all([
    fetchMonthHeads({ yearMonth: dateKey.slice(0, 7) }),
    fetchTransactions({ dateKey, limit: AUDIT_ROW_LIMIT }),
  ]);

  const head = heads[dateKey] || null;
  return auditDayCounters({
    dateKey,
    head: head ? { state: head.state, counters: head.counters } : null,
    rows,
    /* Hitting the limit means the sum is a floor rather than a total, so
       the audit is told not to draw a conclusion from it. */
    truncated: rows.length >= AUDIT_ROW_LIMIT,
  });
}

/** The per-field table. Only the fields that disagree are listed. */
function auditDriftMarkup(audit) {
  if (!audit.drift.length) return "";

  const rows = audit.drift
    .map(
      (d) =>
        "<tr>" +
        '<td data-label="Field">' + escapeHtml(d.label) + "</td>" +
        '<td class="text-right txn-num" data-label="Head says">' + escapeHtml(auditAmount(d, d.head)) + "</td>" +
        '<td class="text-right txn-num" data-label="Sales add up to">' + escapeHtml(auditAmount(d, d.actual)) + "</td>" +
        '<td class="text-right txn-num txn-due" data-label="Out by"><strong>' + escapeHtml(signedINR(d.delta)) + "</strong></td>" +
        "</tr>",
    )
    .join("");

  return (
    '<div class="table-wrap" style="margin-top:.5rem;"><table class="table txn-table"><thead><tr>' +
    "<th>Field</th>" +
    '<th class="text-right">Head says</th>' +
    '<th class="text-right">Sales add up to</th>' +
    '<th class="text-right">Out by</th>' +
    "</tr></thead><tbody>" + rows + "</tbody></table></div>"
  );
}

function auditPillMarkup(audit) {
  const tone = describeAudit(audit).tone;
  const pill = tone === "ok" ? "pill-success" : tone === "warning" ? "pill-warning" : "pill-danger";
  const label = audit.ok
    ? "In step"
    : audit.status === AUDIT_STATUS.INCOMPLETE
      ? "No verdict"
      : "Needs attention";
  return '<span class="pill ' + pill + '">' + label + "</span>";
}

/**
 * What can be done about the report, and the button that does it.
 *
 * Shown for every verdict that is not "in step", because the most
 * common follow-up question is not "what is wrong" but "so what do I
 * do" — and when the answer is "a person has to look at this", saying
 * so plainly is more use than another table.
 */
function auditRepairMarkup(audit) {
  const plan = planDayRepair(audit);
  if (!plan || plan.status === "not-needed") return "";

  if (!plan.repairable) {
    return '<p class="small muted" style="margin:.75rem 0 0;">' + escapeHtml(plan.reason) + "</p>";
  }

  const lines = plan.steps
    .map(
      (s) =>
        "<li>" + escapeHtml(s.label) + ": " +
        escapeHtml(auditAmount(s, s.before)) + " &rarr; " +
        escapeHtml(auditAmount(s, s.after)) + "</li>",
    )
    .join("");

  return (
    '<div class="alert alert-warning" style="margin-top:.75rem;"><div>' +
    "<strong>This day can be put back in step.</strong>" +
    '<p class="small" style="margin:.25rem 0 0;">' + escapeHtml(plan.reason) + "</p>" +
    '<ul class="small" style="margin:.5rem 0 .75rem;padding-left:1.25rem;">' + lines + "</ul>" +
    '<button type="button" class="btn btn-sm btn-primary" data-audit-repair="1" data-date="' +
    escapeHtml(audit.dateKey) + '">Repair ' + escapeHtml(audit.dateKey) + "</button>" +
    "</div></div>"
  );
}

function auditReportMarkup(audit) {
  const { tone, headline, detail } = describeAudit(audit);
  const alert = tone === "ok" ? "success" : tone === "warning" ? "warning" : "error";
  const sales = audit.saleCount === 1 ? "1 sale" : audit.saleCount + " sales";

  return (
    '<div class="alert alert-' + alert + '"><div><strong>' + escapeHtml(headline) + "</strong>" +
    '<p class="small" style="margin:.25rem 0 0;">' + escapeHtml(detail) + "</p></div></div>" +

    '<div class="flex" style="gap:.5rem;flex-wrap:wrap;margin:.75rem 0 .25rem;align-items:center;">' +
    auditPillMarkup(audit) +
    '<span class="pill pill-neutral">' + sales + "</span>" +
    (audit.state ? '<span class="pill pill-neutral">' + (audit.state === "closed" ? "Day closed" : "Day open") + "</span>" : "") +
    '<span class="small muted">Read-only: nothing was changed.</span>' +
    "</div>" +
    auditDriftMarkup(audit) +
    auditRepairMarkup(audit)
  );
}

async function runDayAudit() {
  const dateKey = state.dayKey;
  const btn = document.getElementById("auditDayBtn");
  const out = document.getElementById("auditResult");

  setLoading(btn, true);
  out.innerHTML = auditLoadingMarkup("Checking " + dateKey);
  try {
    out.innerHTML = auditReportMarkup(await readDayForAudit(dateKey));
  } catch (err) {
    console.error("[trustx-ledger] day audit:", err);
    out.innerHTML = ownErrorMarkup(reportError(err), "Could not check that day");
  } finally {
    setLoading(btn, false);
  }
}

async function runDayRepair(dateKey, btn) {
  if (!isValidDateKey(dateKey)) {
    toast("Pick a valid date to repair.", "error");
    return;
  }

  /* Re-checked here, not reused from the report on screen: the day may
     have taken a sale since, and the counters to write are computed from
     the sales. It costs nothing when the cache is warm. */
  setLoading(btn, true);
  let plan;
  try {
    plan = planDayRepair(await readDayForAudit(dateKey));
  } catch (err) {
    setLoading(btn, false);
    console.error("[trustx-ledger] repair pre-check:", err);
    toast(reportError(err), "error");
    return;
  }

  if (!plan.repairable) {
    setLoading(btn, false);
    toast(plan.reason, "error");
    return;
  }

  const ok = await confirm({
    title: "Put " + dateKey + " back in step?",
    message:
      "The day's head will be set to what its " +
      (plan.target.txnCount === 1 ? "1 sale adds up to" : plan.target.txnCount + " sales add up to") +
      ". No sale is created, changed or deleted, and the day stays as it is.",
    confirmText: "Repair the day",
    cancelText: "Cancel",
  });
  if (!ok) {
    setLoading(btn, false);
    return;
  }

  try {
    await repairDayHead(dateKey, plan.target);
    toast(dateKey + " is back in step. Its sales can be edited, settled and deleted again.", "success");
  } catch (err) {
    console.error("[trustx-ledger] repair day head:", err);
    toast(reportError(err), "error");
  }

  /* Shown either way: after a repair the report proves it worked, and
     after a refusal the reason is on screen instead of in a toast. */
  try {
    document.getElementById("auditResult").innerHTML = auditReportMarkup(
      await readDayForAudit(dateKey),
    );
  } catch (err) {
    document.getElementById("auditResult").innerHTML = ownStateMarkup(
      "Could not re-check " + dateKey,
      reportError(err),
    );
  }
  setLoading(btn, false);
}

/** One row per day checked, in date order. */
function auditMonthMarkup(audits, skipped) {
  const broken = audits.filter((a) => !a.ok);
  const rows = audits
    .map((a) => {
      const gross = a.drift.find((d) => d.field === "grossPaise");
      const headCount =
        a.headCounters && Number.isFinite(a.headCounters.txnCount) ? a.headCounters.txnCount : "&mdash;";
      return (
        "<tr>" +
        '<td data-label="Day"><strong>' + escapeHtml(a.dateKey) + "</strong></td>" +
        '<td class="text-right txn-num" data-label="Sales on the head">' + String(headCount) + "</td>" +
        "<td>" + auditPillMarkup(a) + "</td>" +
        '<td class="text-right txn-num txn-due" data-label="Out by">' +
        (gross ? escapeHtml(signedINR(gross.delta)) : "&mdash;") +
        "</td></tr>"
      );
    })
    .join("");

  return (
    '<div class="alert alert-' + (broken.length ? "error" : "success") + '"><div><strong>' +
    (broken.length
      ? broken.length === 1
        ? "1 of " + audits.length + " days is out of step."
        : broken.length + " of " + audits.length + " days are out of step."
      : "All " + audits.length + " days are in step.") +
    "</strong><p class=\"small\" style=\"margin:.25rem 0 0;\">" +
    (broken.length
      ? "Open a day that is not in step to see which field is wrong. Sales can still be added to any of these days, but they cannot be edited, settled or deleted."
      : "Every day's head adds up to its own sales.") +
    "</p></div></div>" +
    (skipped ? '<p class="small muted">' + skipped + " day(s) with a head were not checked (month cap).</p>" : "") +
    '<div class="table-wrap"><table class="table txn-table"><thead><tr>' +
    "<th>Day</th>" +
    '<th class="text-right">Sales on the head</th>' +
    "<th>Status</th>" +
    '<th class="text-right">Out by</th>' +
    "</tr></thead><tbody>" + rows + "</tbody></table></div>"
  );
}

async function runMonthAudit() {
  const dateKey = state.dayKey;
  const yearMonth = dateKey.slice(0, 7);
  const btn = document.getElementById("auditMonthBtn");
  const out = document.getElementById("auditResult");

  let heads;
  try {
    heads = await fetchMonthHeads({ yearMonth });
  } catch (err) {
    console.error("[trustx-ledger] month audit:", err);
    toast(reportError(err), "error");
    return;
  }

  const days = Object.keys(heads).filter((k) => isValidDateKey(k)).sort();
  if (!days.length) {
    out.innerHTML = ownStateMarkup(
      "No day heads in " + yearMonth,
      "Nothing was recorded in this month, so there is nothing to check.",
    );
    return;
  }

  const capped = days.slice(0, AUDIT_MONTH_CAP);
  const ok = await confirm({
    title: "Check every day in " + yearMonth,
    message:
      "This reads the sales of " + capped.length + " day" + (capped.length === 1 ? "" : "s") +
      " that have a day head in this month. It reads and adds up; it changes nothing.",
    confirmText: "Check " + capped.length + " days",
  });
  if (!ok) return;

  setLoading(btn, true);
  const audits = [];
  try {
    /* One day at a time, so the reads are spread out rather than fired as a
       burst, and so the panel can say which day is being read. */
    for (let i = 0; i < capped.length; i++) {
      out.innerHTML = auditLoadingMarkup("Checking " + capped[i] + " (" + (i + 1) + " of " + capped.length + ")");
      audits.push(await readDayForAudit(capped[i]));
    }
    out.innerHTML = auditMonthMarkup(audits, days.length - capped.length);
  } catch (err) {
    console.error("[trustx-ledger] month audit:", err);
    out.innerHTML = ownErrorMarkup(reportError(err), "Could not check that month");
  } finally {
    setLoading(btn, false);
  }
}

/* =========================================================
   Shop — services and trusted browsers
   -----------------------------------------------------------------
   The two things an owner maintains rather than reads. Both lists are
   records the rules will not let anyone else touch, so what happens
   here is enforced rather than suggested.
   ========================================================= */

function wireShop() {
  document.getElementById("addSvcSave").addEventListener("click", saveNewService);
  document.getElementById("addSvcClear").addEventListener("click", () => {
    document.getElementById("addSvcName").value = "";
    document.getElementById("addSvcPrice").value = "";
  });
  wireSeedDefaults();
  wireDevices();
}

/** Load both lists when the tab opens. */
async function loadShop() {
  await Promise.all([loadServicesList(), loadAccessGrants()]);
}

/* ---------- Services ---------- */

/**
 * Re-run the default catalog seed. Every protected page already does this
 * on sign-in, so the button is a repair tool: it reports how much is still
 * missing, never duplicates a service, and disables itself once the catalog
 * covers the list.
 */
function wireSeedDefaults() {
  const btn = document.getElementById("seedSvcBtn");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    let missing = [];
    try {
      const existing = await fetchServices({ includeInactive: true });
      missing = findMissingCatalogServices(existing);
    } catch (err) {
      toast(reportError(err), "error");
      return;
    }

    if (!missing.length) {
      toast("Your catalog already covers the default list.", "info");
      return;
    }

    const ok = await confirm({
      title: "Add default services",
      htmlMessage:
        '<p class="small">This adds ' + missing.length + " of " + SERVICE_CATALOG.length +
        " default services at &curren;0, in counter order. You can rename, re-price or archive any of them afterwards.</p>" +
        '<p class="small muted" style="margin-bottom:0;">' +
        missing.map((m) => escapeHtml(m.name)).join(", ") +
        "</p>",
      confirmText: "Add " + missing.length,
      variant: "primary",
    });
    if (!ok) return;

    setLoading(btn, true);
    btn.textContent = "Adding…";
    try {
      /* 25 sequential writes is a visible wait on a slow connection, so
         report progress rather than leaving the button inert. */
      const { created } = await seedDefaultServices({
        onProgress: ({ done, total }) => {
          btn.textContent = "Adding " + done + "/" + total + "…";
        },
      });
      toast(
        created.length
          ? created.length + " services added. Set your rates in the list below."
          : "Nothing to add.",
        "success",
      );
    } catch (err) {
      toast(reportError(err), "error");
    } finally {
      /* Stay inert until the refreshed list has recomputed the count. */
      setLoading(btn, true);
      loadServicesList();
    }
  });
}

/** Keep the seed button honest about how many defaults are still missing. */
function updateSeedButton(services) {
  const btn = document.getElementById("seedSvcBtn");
  if (!btn) return;
  const missing = findMissingCatalogServices(services);
  btn.textContent = missing.length
    ? "Add " + missing.length + " default" + (missing.length === 1 ? "" : "s")
    : "Defaults added";
  btn.title = missing.length
    ? "Add the " + missing.length + " default service(s) not in your catalog yet"
    : "Your catalog already covers the default list";
  setLoading(btn, missing.length === 0);
}

async function saveNewService() {
  const nameInput = document.getElementById("addSvcName");
  const priceInput = document.getElementById("addSvcPrice");
  const btn = document.getElementById("addSvcSave");
  const name = nameInput.value.trim();
  const price = priceInput.value;

  if (!name) {
    toast("Enter a service name.", "error");
    return;
  }
  if (rateToPaise(price) === null) {
    toast("Enter a valid rate.", "error");
    return;
  }

  setLoading(btn, true);
  try {
    const created = await createService({ name, price });
    nameInput.value = "";
    priceInput.value = "";
    toast('Service "' + created.name + '" added.', "success");
    await loadServicesList();
  } catch (err) {
    toast(reportError(err), "error");
  } finally {
    setLoading(btn, false);
  }
}

function serviceRow(s) {
  const id = escapeHtml(s.serviceId);
  return (
    '<div class="own-row">' +
    '<div class="own-svc-head"><div class="own-ic own-ic-service">' + svg("services") + "</div>" +
    '<div class="own-row-main"><div class="own-row-sub">' + (s.active ? "Active service" : "Archived service") + "</div></div>" +
    '<div class="own-amt"><div class="own-amt-value">' + escapeHtml("₹" + paiseToInput(s.pricePaise)) + "</div>" +
    '<div class="own-amt-sub">rate</div></div></div>' +
    '<div class="own-row-fields">' +
    '<input class="input" data-svc-name="' + id + '" type="text" maxlength="80" value="' + escapeHtml(s.name) + '" aria-label="Service name" />' +
    '<input class="input is-rate" data-svc-price="' + id + '" type="text" inputmode="decimal" value="' + escapeHtml(paiseToInput(s.pricePaise)) + '" aria-label="Rate in rupees" />' +
    "</div>" +
    '<div class="own-row-actions">' +
    '<span class="badge ' + (s.active ? "badge-success" : "badge-neutral") + '">' + (s.active ? "Active" : "Archived") + "</span>" +
    '<div class="own-row-actions-end">' +
    '<button type="button" class="btn btn-primary btn-sm" data-svc-save="' + id + '">Save</button>' +
    '<button type="button" class="btn btn-sm ' + (s.active ? "btn-secondary" : "btn-primary") + '" data-svc-toggle="' + id + '">' + (s.active ? "Archive" : "Restore") + "</button>" +
    "</div></div></div>"
  );
}

async function loadServicesList() {
  const list = document.getElementById("servicesList");
  if (!list) return;
  if (!list.children.length) {
    list.innerHTML = skelRowsMarkup(3);
  }
  try {
    const services = await fetchServices({ includeInactive: true });
    updateSeedButton(services);
    const activeCount = services.filter((s) => s.active).length;
    const svcCount = document.getElementById("svcCount");
    if (svcCount) svcCount.textContent = String(activeCount);
    list.innerHTML =
      services.map(serviceRow).join("") ||
      '<div class="own-loading">No services yet — use the box above.</div>';

    services.forEach((s) => {
      const saveBtn = list.querySelector('[data-svc-save="' + CSS.escape(s.serviceId) + '"]');
      const nameInput = list.querySelector('[data-svc-name="' + CSS.escape(s.serviceId) + '"]');
      const priceInput = list.querySelector('[data-svc-price="' + CSS.escape(s.serviceId) + '"]');
      if (!saveBtn || !nameInput || !priceInput) return;

      saveBtn.addEventListener("click", async () => {
        setLoading(saveBtn, true);
        try {
          await updateService(s.serviceId, { name: nameInput.value, price: priceInput.value });
          toast("Service updated.", "success");
          await loadServicesList();
        } catch (err) {
          toast(reportError(err), "error");
        } finally {
          setLoading(saveBtn, false);
        }
      });

      list.querySelector('[data-svc-toggle="' + CSS.escape(s.serviceId) + '"]').addEventListener("click", async () => {
        const nextActive = !s.active;
        const ok = await confirm({
          title: nextActive ? "Restore service" : "Archive service",
          message: nextActive
            ? '"' + s.name + '" will appear in the service list again.'
            : '"' + s.name + '" will be hidden from quick entry. Existing transactions are kept.',
          confirmText: nextActive ? "Restore" : "Archive",
          variant: nextActive ? "primary" : "danger",
        });
        if (!ok) return;
        try {
          await updateService(s.serviceId, { active: nextActive });
          toast(nextActive ? "Service restored." : "Service archived.", "success");
          await loadServicesList();
        } catch (err) {
          toast(reportError(err), "error");
        }
      });
    });
  } catch (err) {
    /* The seed button holds its loading state across a refresh so it cannot
       be double-clicked mid-seed — so release it here, where we know the
       count could not be recomputed. */
    const seedBtn = document.getElementById("seedSvcBtn");
    if (seedBtn) {
      setLoading(seedBtn, false);
      seedBtn.textContent = "Add defaults";
    }
    list.innerHTML = ownErrorMarkup(reportError(err));
  }
}

/* ---------- Trusted browsers ---------- */

/**
 * These rows are `accessGrants/{uid}` — the same records firestore.rules
 * checks before it serves any money, so Revoke here is not a UI state: the
 * very next read that browser makes is denied by the backend.
 */
function wireDevices() {
  document.getElementById("devicesRefreshBtn").addEventListener("click", loadAccessGrants);

  const list = document.getElementById("devicesList");
  list.addEventListener("click", async (event) => {
    const btn = event.target.closest("button[data-grant-action]");
    if (!btn) return;
    const { grantAction, grantUid } = btn.dataset;
    if (!grantUid) return;

    const isThis = grantUid === state.thisUid;

    if (grantAction === "revoke") {
      const ok = await confirm({
        title: "Revoke this browser?",
        message:
          (isThis ? "This browser will need to sign in again on its next visit. " : "") +
          "It cannot read or record anything until it is restored or signs in with Google again.",
        confirmText: "Revoke",
        variant: "danger",
      });
      if (!ok) return;
      try {
        await revokeGrant(grantUid);
        toast(isThis ? "This browser revoked. It will need the code next time." : "Browser revoked.", "success");
      } catch (err) {
        toast(reportError(err), "error");
      }
    } else if (grantAction === "restore") {
      const ok = await confirm({
        title: "Restore this browser?",
        message: "It will open the ledger with its Google account again.",
        confirmText: "Restore",
        variant: "primary",
      });
      if (!ok) return;
      try {
        await restoreGrant(grantUid);
        toast("Browser restored.", "success");
      } catch (err) {
        toast(reportError(err), "error");
      }
    } else if (grantAction === "remove") {
      const ok = await confirm({
        title: "Remove this browser?",
        message:
          (isThis ? "This browser will need to sign in again on its next visit. " : "") +
          "Its trust record is deleted and cannot be restored — it must sign in with Google again.",
        confirmText: "Remove",
        variant: "danger",
      });
      if (!ok) return;
      try {
        await removeGrant(grantUid);
        toast("Browser removed.", "success");
      } catch (err) {
        toast(reportError(err), "error");
      }
    }
    await loadAccessGrants();
  });
}

function fmtTs(ts) {
  if (!ts) return "—";
  const dt = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(dt.getTime())) return "—";
  return escapeHtml(formatKolkataLong(dt) + ", " + formatKolkataTime(dt));
}

function grantRow(g) {
  const isThis = g.uid === state.thisUid;
  const isAdmin = g.role === "admin";
  const label = String(g.label || "Unnamed browser").trim() || "Unnamed browser";
  const ua = (g.client && g.client.ua) || "";
  const subBits = [ua, g.client && g.client.lang ? g.client.lang : ""].filter(Boolean);

  return (
    '<div class="own-row">' +
    '<div class="own-row-main">' +
    '<div class="own-row-title">' + escapeHtml(label) +
    (isThis ? ' <span class="badge badge-accent">This browser</span>' : "") +
    (isAdmin ? ' <span class="badge badge-neutral">Owner</span>' : "") +
    "</div>" +
    '<div class="own-row-sub">' + escapeHtml(subBits.join(" &middot; ")) + "</div>" +
    '<div class="own-row-sub small">' + "Trusted " + fmtTs(g.createdAt) +
    " &middot; Last used " + fmtTs(g.lastUsedAt) + "</div>" +
    "</div>" +
    '<div class="own-row-actions">' +
    '<span class="badge ' + (g.active ? "badge-success" : "badge-neutral") + '">' +
    (g.active ? "Active" : "Revoked") + "</span>" +
    '<div class="own-row-actions-end">' +
    (g.active
      ? '<button type="button" class="btn btn-secondary btn-sm" data-grant-action="revoke" data-grant-uid="' + escapeHtml(g.uid) + '">Revoke</button>'
      : '<button type="button" class="btn btn-primary btn-sm" data-grant-action="restore" data-grant-uid="' + escapeHtml(g.uid) + '">Restore</button>') +
    '<button type="button" class="btn btn-secondary btn-sm" data-grant-action="remove" data-grant-uid="' + escapeHtml(g.uid) + '">Remove</button>' +
    "</div></div></div>"
  );
}

async function loadAccessGrants() {
  const list = document.getElementById("devicesList");
  if (!list) return;
  if (!list.children.length) {
    list.innerHTML = skelRowsMarkup(2);
  }
  try {
    const grants = await listAccessGrants();
    const deviceCount = document.getElementById("deviceCount");
    if (deviceCount) deviceCount.textContent = String(grants.filter((g) => g.active).length);
    list.innerHTML = grants.length
      ? grants.map((g) => grantRow(g)).join("")
      : '<div class="own-loading">No trusted browsers yet.</div>';
  } catch (err) {
    console.error("[trustx-ledger] access grants:", err);
    list.innerHTML = ownErrorMarkup(reportError(err));
  }
}

/* =========================================================
   Small shared blocks of markup
   ========================================================= */

function skelTilesMarkup() {
  return (
    '<div class="stat-card stat-span-2 fin-skel-card" aria-hidden="true"><span class="skel fin-skel-kicker"></span><span class="skel fin-skel-big"></span></div>' +
    '<div class="stat-card fin-skel-card" aria-hidden="true"><span class="skel fin-skel-kicker"></span><span class="skel fin-skel-val"></span></div>' +
    '<div class="stat-card fin-skel-card" aria-hidden="true"><span class="skel fin-skel-kicker"></span><span class="skel fin-skel-val"></span></div>' +
    '<div class="stat-card fin-skel-card" aria-hidden="true"><span class="skel fin-skel-kicker"></span><span class="skel fin-skel-val"></span></div>' +
    '<div class="stat-card stat-span-2 stat-net fin-skel-card" aria-hidden="true"><span class="skel fin-skel-kicker"></span><span class="skel fin-skel-val"></span></div>'
  );
}

function skelRowsMarkup(count = 3) {
  let out = "";
  for (let i = 0; i < count; i++) {
    out +=
      '<div class="own-txn fin-skel-row" aria-hidden="true">' +
      '<span class="skel fin-skel-ic"></span>' +
      '<div class="own-row-main"><span class="skel fin-skel-line"></span><span class="skel fin-skel-line-sm"></span></div>' +
      '<span class="skel fin-skel-amt"></span>' +
      "</div>";
  }
  return out;
}

function ownStateMarkup(title, body) {
  return '<div class="state"><h3>' + escapeHtml(title) + "</h3><p>" + escapeHtml(body) + "</p></div>";
}

function ownErrorMarkup(message, title = "Could not load that") {
  return '<div class="state is-error"><h3>' + escapeHtml(title) + "</h3><p>" + escapeHtml(message) + "</p></div>";
}
