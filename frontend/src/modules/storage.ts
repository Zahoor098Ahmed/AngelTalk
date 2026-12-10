import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChildProfile, AppSettings, ContentTag, TherapyGoal, DoctorContact, ClinicalNote, CareLogEntry, CaregiverPasscard } from "../types";

const CHILDREN_KEY = "kiddocare_children";
/** Email of the parent signed in on this phone (written by backendSync). */
export const PARENT_KEY = "angeltalk_parent_account_email";
const SETTINGS_KEY = "kiddocare_settings";
const USAGE_KEY = "kiddocare_usage";

const DEFAULT_SETTINGS: AppSettings = {
  language: "en-US",
  fontSize: "large",
  highContrast: false,
  soundEnabled: true,
  reduceMotion: false,
  languageSelected: false,
  hapticsEnabled: true,
  speechRate: 0.9,
  boardColumns: 3,
  kioskMode: false,
  voiceType: "boy",
  boardMode: "phrase",
  bilingualDisplay: false,
  simpleMode: true,
  userRole: "parent",
  visibleVerbForms: ["1st", "s", "2nd", "3rd", "4th"],
  visibleNounForms: ["one", "many", "ones", "manys"],
};

export const defaultTags: ContentTag[] = ["colors", "numbers", "shapes", "animals", "music", "stories", "art", "nature"];

export interface UsageData {
  /** Lifetime tap counts per word, used for the Vocabulary "most used words" ranking. */
  wordTotals: Record<string, number>;
  /** Word taps bucketed by day-of-week (0=Sun..6=Sat), rolling week-over-week. */
  wordsByDay: [number, number, number, number, number, number, number];
  /** Last recorded schedule-completion percentage per day-of-week. */
  scheduleByDay: [number, number, number, number, number, number, number];
  lastPlayedDate: string | null;
  /** Legacy alias preserved for backwards compatibility. Treat as consecutiveDays below. */
  gameStreak: number;
  /** Clinical name for the same value: number of consecutive days the child has used the board. */
  consecutiveDays: number;
  /** Longest sentence ever spoken (by word count). */
  longestSentenceLength: number;
  /** Word labels of the longest sentence (first occurrence). */
  longestSentenceWords: string[];
  /** Number of full sentences spoken (play-sentence events). */
  sentencesSpoken: number;
  /** Number of "I made a mistake / undo" corrections used. */
  correctionsUsed: number;
}

const DEFAULT_USAGE: UsageData = {
  wordTotals: {},
  wordsByDay: [0, 0, 0, 0, 0, 0, 0],
  scheduleByDay: [0, 0, 0, 0, 0, 0, 0],
  lastPlayedDate: null,
  gameStreak: 0,
  consecutiveDays: 0,
  longestSentenceLength: 0,
  longestSentenceWords: [],
  sentencesSpoken: 0,
  correctionsUsed: 0,
};

/** Children of the signed-in parent account: the only ones the app shows. */
let childrenCache: ChildProfile[] = [];
/** Children of other parent accounts used on this phone: kept safe, never shown. */
let otherAccountsChildren: ChildProfile[] = [];
let activeAccount: string | null = null;
let settingsCache: AppSettings = DEFAULT_SETTINGS;
let usageCache: Record<string, UsageData> = {};
let hydrated = false;

export async function hydrateStorage(): Promise<void> {
  try {
    const [rawChildren, rawSettings, rawUsage, parentEmail] = await Promise.all([
      AsyncStorage.getItem(CHILDREN_KEY),
      AsyncStorage.getItem(SETTINGS_KEY),
      AsyncStorage.getItem(USAGE_KEY),
      AsyncStorage.getItem(PARENT_KEY),
    ]);
    activeAccount = parentEmail;
    // children saved before accounts existed have no email: they go to the signed-in parent
    let needsSave = splitByAccount(rawChildren ? JSON.parse(rawChildren) : []);
    settingsCache = rawSettings ? { ...DEFAULT_SETTINGS, ...JSON.parse(rawSettings) } : DEFAULT_SETTINGS;
    if (settingsCache.tilesPerRow == null && settingsCache.homeTilesPerRow != null) {
      settingsCache = { ...settingsCache, tilesPerRow: settingsCache.homeTilesPerRow };
    }
    // the Sound switch was removed from Settings: sounds are always on (it could have been left off)
    // these switches were removed from Settings too: keep the app on its standard behaviour
    settingsCache = { ...settingsCache, soundEnabled: true, boardMode: "phrase", bilingualDisplay: false, hapticsEnabled: true, reduceMotion: false };
    usageCache = rawUsage ? migrateUsage(JSON.parse(rawUsage)) : {};

    // Auto-heal baseline stars if a child has already played games before
    childrenCache = childrenCache.map((c) => {
      const u = usageCache[c.id];
      if ((!c.stars || c.stars === 0) && u && ((u.consecutiveDays ?? 0) > 0 || (u.gameStreak ?? 0) > 0 || u.lastPlayedDate)) {
        needsSave = true;
        return { ...c, stars: Math.max(c.stars ?? 0, 8) };
      }
      return c;
    });
    if (needsSave) {
      saveChildren(childrenCache);
    }
  } catch {
    childrenCache = [];
    otherAccountsChildren = [];
    settingsCache = DEFAULT_SETTINGS;
    usageCache = {};
  }
  hydrated = true;
}

/** Fills the two lists from all saved children; true when a child without an email was given to the signed-in parent. */
function splitByAccount(all: ChildProfile[]): boolean {
  const email = activeAccount;
  let claimed = false;
  const mine: ChildProfile[] = [];
  const others: ChildProfile[] = [];
  for (const c of all) {
    if (email && !c.accountEmail) {
      claimed = true;
      mine.push({ ...c, accountEmail: email });
    } else if (email && c.accountEmail === email) mine.push(c);
    else others.push(c);
  }
  childrenCache = mine;
  otherAccountsChildren = others;
  return claimed;
}

/** The parent whose children are shown right now (null = signed out). */
export function getActiveAccount(): string | null {
  return activeAccount;
}

/** Call on sign-in (email) and sign-out (null): shows only that parent's children. Nothing is deleted. */
export function setActiveAccount(email: string | null): void {
  const all = [...otherAccountsChildren, ...childrenCache];
  activeAccount = email;
  if (splitByAccount(all)) saveChildren(childrenCache);
}

/** After an account is deleted: removes its children, face data and progress from this phone, then signs out. */
export function forgetActiveAccountChildren(): void {
  for (const c of childrenCache) delete usageCache[c.id];
  saveUsage();
  saveChildren([]);
  setActiveAccount(null);
}

/** The server says these children belong to the signed-in parent: take over copies kept under another email. */
export function adoptChildren(ids: string[]): void {
  const wanted = new Set(ids);
  const found = otherAccountsChildren.filter((c) => wanted.has(c.id));
  if (!found.length || !activeAccount) return;
  otherAccountsChildren = otherAccountsChildren.filter((c) => !wanted.has(c.id));
  saveChildren([...childrenCache, ...found.map((c) => ({ ...c, accountEmail: activeAccount ?? undefined }))]);
}

function migrateUsage(input: Record<string, UsageData>): Record<string, UsageData> {
  const out: Record<string, UsageData> = {};
  for (const [id, u] of Object.entries(input)) {
    const base = {
      ...DEFAULT_USAGE,
      ...u,
      wordsByDay: [...(u.wordsByDay ?? DEFAULT_USAGE.wordsByDay)] as UsageData["wordsByDay"],
      scheduleByDay: [...(u.scheduleByDay ?? DEFAULT_USAGE.scheduleByDay)] as UsageData["scheduleByDay"],
    };
    out[id] = {
      ...base,
      consecutiveDays: base.consecutiveDays ?? base.gameStreak ?? 0,
      longestSentenceLength: base.longestSentenceLength ?? 0,
      longestSentenceWords: base.longestSentenceWords ?? [],
      sentencesSpoken: base.sentencesSpoken ?? 0,
      correctionsUsed: base.correctionsUsed ?? 0,
    };
  }
  return out;
}

function emptyUsage(): UsageData {
  return {
    ...DEFAULT_USAGE,
    wordTotals: {},
    wordsByDay: [...DEFAULT_USAGE.wordsByDay],
    scheduleByDay: [...DEFAULT_USAGE.scheduleByDay],
    longestSentenceWords: [],
  };
}

export function isHydrated(): boolean {
  return hydrated;
}

export function loadChildren(): ChildProfile[] {
  return childrenCache;
}

export function getChild(childId: string): ChildProfile | null {
  return childrenCache.find((c) => c.id === childId) ?? null;
}

export function awardChildStars(childId: string, count: number = 1): ChildProfile | null {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return null;
  const nextStars = Math.max(0, (child.stars ?? 0) + count);
  const updated: ChildProfile = { ...child, stars: nextStars };
  updateChild(updated);
  return updated;
}

function sanitizeChildrenForStorage(children: ChildProfile[]): ChildProfile[] {
  return children.map((c) => {
    // If photoUrl is an enormous raw base64 string (> 50KB), strip it to prevent QuotaExceededError in localStorage
    if (c.photoUrl && c.photoUrl.startsWith("data:") && c.photoUrl.length > 50000) {
      return { ...c, photoUrl: undefined };
    }
    return c;
  });
}

export function saveChildren(children: ChildProfile[]): void {
  const email = activeAccount;
  childrenCache = email ? children.map((c) => (c.accountEmail === email ? c : { ...c, accountEmail: email })) : children;
  const sanitized = sanitizeChildrenForStorage([...otherAccountsChildren, ...childrenCache]);
  const payload = JSON.stringify(sanitized);
  AsyncStorage.setItem(CHILDREN_KEY, payload).catch((err) => {
    console.warn("[storage] Warning: saving children failed, trying stripped fallback:", err);
    // Extreme fallback: strip all photoUrls
    const stripped = sanitized.map((c) => ({ ...c, photoUrl: undefined }));
    AsyncStorage.setItem(CHILDREN_KEY, JSON.stringify(stripped)).catch((err2) => {
      console.error("[storage] Fatal: Could not save children to AsyncStorage:", err2);
    });
  });
}

export function addChild(child: ChildProfile): void {
  saveChildren([...childrenCache, child]);
  import("./cloudConnect").then((m) => m.syncNow()).catch(() => {});
}

export function updateChild(updated: ChildProfile): void {
  const idx = childrenCache.findIndex((c) => c.id === updated.id);
  if (idx < 0) return;
  const next = [...childrenCache];
  next[idx] = updated;
  saveChildren(next);
  import("./cloudConnect").then((m) => m.syncNow()).catch(() => {});
}

export function deleteChild(id: string): void {
  saveChildren(childrenCache.filter((c) => c.id !== id));
  import("./cloudConnect").then((m) => m.syncNow()).catch(() => {});
}

export function loadSettings(): AppSettings {
  return settingsCache;
}

export function saveSettings(settings: AppSettings): void {
  settingsCache = settings;
  AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
}

function saveUsage(): void {
  AsyncStorage.setItem(USAGE_KEY, JSON.stringify(usageCache)).catch(() => {});
}

export function getUsage(childId: string): UsageData {
  return usageCache[childId] ?? DEFAULT_USAGE;
}

export function recordWordUsage(childId: string, word: string): void {
  const current = usageCache[childId] ?? emptyUsage();
  const day = new Date().getDay();
  const wordsByDay = [...current.wordsByDay] as UsageData["wordsByDay"];
  wordsByDay[day] += 1;
  usageCache[childId] = {
    ...current,
    wordTotals: { ...current.wordTotals, [word]: (current.wordTotals[word] ?? 0) + 1 },
    wordsByDay,
  };
  saveUsage();

  // Progress active speech therapy goals if present
  const child = childrenCache.find((c) => c.id === childId);
  if (child && child.therapyGoals) {
    let changed = false;
    const goals = child.therapyGoals.map((g) => {
      if (g.category === "speech" && !g.completed) {
        const nextCount = g.currentCount + 1;
        const completed = nextCount >= g.targetCount;
        changed = true;
        return { ...g, currentCount: nextCount, completed };
      }
      return g;
    });
    if (changed) {
      updateChild({ ...child, therapyGoals: goals });
    }
  }
}

export function addTherapyGoal(childId: string, goal: TherapyGoal): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentGoals = child.therapyGoals || [];
  updateChild({ ...child, therapyGoals: [...currentGoals, goal] });
}

export function updateTherapyGoal(childId: string, goal: TherapyGoal): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentGoals = child.therapyGoals || [];
  const next = currentGoals.map((g) => (g.id === goal.id ? goal : g));
  updateChild({ ...child, therapyGoals: next });
}

export function deleteTherapyGoal(childId: string, goalId: string): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentGoals = child.therapyGoals || [];
  updateChild({ ...child, therapyGoals: currentGoals.filter((g) => g.id !== goalId) });
}

export function addClinicalNote(childId: string, note: ClinicalNote): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentNotes = child.clinicalNotes || [];
  updateChild({ ...child, clinicalNotes: [note, ...currentNotes] });
}

export function deleteClinicalNote(childId: string, noteId: string): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentNotes = child.clinicalNotes || [];
  updateChild({ ...child, clinicalNotes: currentNotes.filter((n) => n.id !== noteId) });
}

export function updateDoctorContact(childId: string, contact: DoctorContact): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  updateChild({ ...child, doctorContact: contact });
}

export function recordScheduleAdherence(childId: string, percent: number): void {
  const current = usageCache[childId] ?? emptyUsage();
  const day = new Date().getDay();
  const scheduleByDay = [...current.scheduleByDay] as UsageData["scheduleByDay"];
  scheduleByDay[day] = Math.round(percent);
  usageCache[childId] = { ...current, scheduleByDay };
  saveUsage();
}

export function recordGamePlayed(childId: string): void {
  const current = usageCache[childId] ?? emptyUsage();
  const todayStr = new Date().toISOString().slice(0, 10);
  if (current.lastPlayedDate === todayStr) return;

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const wasYesterday = current.lastPlayedDate === yesterday.toISOString().slice(0, 10);
  const next = wasYesterday ? (current.consecutiveDays ?? current.gameStreak ?? 0) + 1 : 1;

  usageCache[childId] = {
    ...current,
    lastPlayedDate: todayStr,
    gameStreak: next,
    consecutiveDays: next,
  };
  saveUsage();
}

export function recordSentencePlayed(childId: string, words: string[]): void {
  const current = usageCache[childId] ?? emptyUsage();
  const len = words.length;
  const longest = len > (current.longestSentenceLength ?? 0);
  usageCache[childId] = {
    ...current,
    sentencesSpoken: (current.sentencesSpoken ?? 0) + 1,
    longestSentenceLength: longest ? len : current.longestSentenceLength,
    longestSentenceWords: longest ? words : current.longestSentenceWords,
  };
  saveUsage();
}

export function recordCorrectionUsed(childId: string): void {
  const current = usageCache[childId] ?? emptyUsage();
  usageCache[childId] = {
    ...current,
    correctionsUsed: (current.correctionsUsed ?? 0) + 1,
  };
  saveUsage();
}

export function addCareLog(childId: string, entry: CareLogEntry): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentLogs = child.careLogs || [];
  updateChild({ ...child, careLogs: [entry, ...currentLogs] });
}

export function deleteCareLog(childId: string, entryId: string): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  const currentLogs = child.careLogs || [];
  updateChild({ ...child, careLogs: currentLogs.filter((l) => l.id !== entryId) });
}

export function updateCaregiverPasscard(childId: string, passcard: CaregiverPasscard): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child) return;
  updateChild({ ...child, passcard });
}

export function incrementTherapyGoal(childId: string, goalId: string, amount: number = 1): void {
  const child = childrenCache.find((c) => c.id === childId);
  if (!child || !child.therapyGoals) return;
  const nextGoals = child.therapyGoals.map((g) => {
    if (g.id !== goalId) return g;
    const nextCount = Math.min(g.targetCount, g.currentCount + amount);
    return {
      ...g,
      currentCount: nextCount,
      completed: nextCount >= g.targetCount,
    };
  });
  updateChild({ ...child, therapyGoals: nextGoals });
}
