/**
 * Connects the app to the Angel Talk server (and so to the admin panel), quietly in the background:
 *
 *  - every install gets its own family account on the server automatically (no sign-up screen)
 *  - only basic child/account profiles are sent up; personal words, boards and activity stay local
 *  - words, folders and verbs that were added in the admin panel come down and join the board
 *
 * Works offline-first: with no internet or no server nothing happens, and it simply tries again later.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { authFetch, checkServerHealth, getAccessToken, isSignedIn } from "./backendSync";
import {
  addWord,
  addWordsBulk,
  childCategories,
  createBlankCategory,
  ensureCategoriesLoaded,
  getCategory,
  isDeletedWord,
  topLevelCategories,
} from "./customCategories";
import { adoptChildren, defaultTags, dropChildren, forgetRemovedChildren, getActiveAccount, getRemovedChildren, loadChildren, saveChildren, setAsideChildren } from "./storage";
import { buildProfileRecords } from "./cloudProfiles";
import { canonicalWordEn, registerTranslations } from "./i18n";
import { registerVerbForms, sFormOf, type VerbForms } from "./verbForms";
import type { ChildProfile, CustomCategory, CustomWord } from "../types";

const ACCOUNT_KEY = "angeltalk_cloud_account";
const SENT_KEY = "angeltalk_cloud_profiles_sent_v1";
const CONTENT_SINCE_KEY = "angeltalk_cloud_content_since";
const ADMIN_VERBS_KEY = "angeltalk_cloud_admin_verbs";
const SYNC_EVERY_MS = 5 * 60 * 1000;
const BATCH = 400;

type Mutation = { table: string; id: string; action: "UPSERT" | "DELETE"; clientUpdatedAt: string; data: Record<string, unknown> };

let started = false;
let running: Promise<void> | null = null;
let again = false;

// ---------- something the parent must do before syncing can go on ----------

/** "signin": the session ended; "limit": this many children do not fit in the number the parent chose. */
export type SyncNotice = { kind: "signin" } | { kind: "limit"; count: number };
let notice: SyncNotice | null = null;
const noticeListeners = new Set<() => void>();
export const getSyncNotice = (): SyncNotice | null => notice;
export function subscribeSyncNotice(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
}
function setNotice(next: SyncNotice | null): void {
  if (JSON.stringify(next) === JSON.stringify(notice)) return;
  notice = next;
  noticeListeners.forEach((listener) => listener());
}

// ---------- account ----------

function randomString(len: number): string {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += abc[Math.floor(Math.random() * abc.length)];
  return out;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Syncs only for the parent account signed in on the sign-in screen.
 * (Older versions silently created a hidden "family-…@devices.angeltalk.app" account per install;
 * that is gone, so nobody can use the app without their own sign-up.)
 */
async function ensureSignedIn(): Promise<boolean> {
  if (!(await isSignedIn())) return false;
  if (await getAccessToken()) {
    const me = await authFetch("/api/v1/auth/me");
    return me.ok;
  }
  return false;
}

// ---------- sending ----------

const FORM_FROM_SERVER: Record<string, CustomWord["verbFormTag"]> = { first: "1st", s_es: "s", second: "2nd", third: "3rd", fourth: "4th" };

const hashOf = (v: unknown) => {
  const s = JSON.stringify(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
};


/**
 * Tells the server which children the parent removed on this device. Goes before pushChanges, so the
 * freed places can be used by children still waiting. Whatever does not get through is sent next time.
 */
async function pushRemovals(onServer: ServerChildren): Promise<void> {
  const ids = getRemovedChildren();
  if (!ids.length) return;
  const mutations = ids.map((id): Mutation => {
    // another device's clock may run ahead: the removal still has to count as the newest change
    const last = Date.parse(onServer.get(id) ?? "") || 0;
    return { table: "children", id, action: "DELETE", clientUpdatedAt: new Date(Math.max(Date.now(), last + 1)).toISOString(), data: {} };
  });
  const res = await authFetch("/api/v1/sync/push", { method: "POST", body: JSON.stringify({ mutations }) });
  if (!res.ok) return;
  const results: { id: string; status: string; reason?: string }[] = (await res.json()).data?.results ?? [];
  // "Unauthorized access": already removed from another device
  const done = results.filter((r) => r.status === "applied" || (r.status === "rejected" && r.reason?.startsWith("Unauthorized access")));
  forgetRemovedChildren(done.map((r) => r.id));
}

/** @param onServer this account's children on the server */
async function pushChanges(onServer: ServerChildren): Promise<number> {
  const account = getActiveAccount();
  const sent = await readJson<Record<string, string>>(SENT_KEY, {});
  const records = buildProfileRecords(loadChildren());
  const now = new Date().toISOString();
  const mutations: (Mutation & { key: string; hash: string })[] = [];
  const present = new Set<string>();

  for (const r of records) {
    present.add(r.key);
    const hash = hashOf(r.data);
    // "sent" may date from another account on this device: a child the server does not list is sent again
    if (sent[r.key] !== hash || !onServer.has(r.id)) mutations.push({ key: r.key, hash, table: r.table, id: r.id, action: "UPSERT", clientUpdatedAt: now, data: r.data });
  }
  // Forget obsolete local bookkeeping without ever uploading old board tombstones.
  for (const key of Object.keys(sent)) if (!present.has(key)) delete sent[key];
  if (mutations.length === 0) {
    setNotice(null);
    return 0;
  }

  // children first: everything else belongs to a child
  mutations.sort((a, b) => Number(b.table === "children") - Number(a.table === "children"));
  let applied = 0;
  let overLimit = 0;
  for (let i = 0; i < mutations.length; i += BATCH) {
    const part = mutations.slice(i, i + BATCH);
    const res = await authFetch("/api/v1/sync/push", {
      method: "POST",
      body: JSON.stringify({ mutations: part.map(({ key: _k, hash: _h, ...m }) => m) }),
    });
    if (!res.ok) break;
    const json = await res.json();
    const results: { id: string; status: string; reason?: string }[] = json.data?.results ?? [];
    const okIds = new Set(results.filter((r) => r.status === "applied" || r.status === "skipped_stale").map((r) => r.id));
    overLimit += results.filter((r) => r.status === "rejected" && r.reason?.startsWith("Child limit")).length;
    const notOurs = results.filter((r) => r.status === "rejected" && r.reason?.startsWith("Unauthorized access")).map((r) => r.id);
    if (notOurs.length && getActiveAccount() === account) setAsideChildren(notOurs);
    for (const m of part) {
      if (!okIds.has(m.id)) continue;
      applied++;
      if (m.action === "DELETE") delete sent[m.key];
      else sent[m.key] = m.hash;
    }
    await AsyncStorage.setItem(SENT_KEY, JSON.stringify(sent));
  }
  setNotice(overLimit ? { kind: "limit", count: overLimit } : null);
  return applied;
}

// ---------- children of this account (server -> this device) ----------

/** This account's children on the server: id -> when a device last changed it. */
type ServerChildren = Map<string, string | undefined>;

/**
 * Adds the account's children that are not on this device yet: after sign-in, and on every sync,
 * so a child added on the laptop also shows up on the phone, and one removed there also goes here.
 * Returns the children the server has for this account (null when it could not be asked). Only the basic profile (name, age) is
 * on the server; boards stay on the device they were made on.
 */
export async function restoreAccountChildren(): Promise<ServerChildren | null> {
  const account = getActiveAccount();
  const meRes = await authFetch("/api/v1/auth/me");
  if (!meRes.ok) return null;
  const myId = (await meRes.json())?.data?.user?.id as string | undefined;
  const res = await authFetch("/api/v1/sync/pull");
  if (!myId || !res.ok) return null;
  type ServerChild = { _id: string; ownerId: string; name: string; age: number; diagnoses?: ChildProfile["diagnoses"]; photoUrl?: string; clientUpdatedAt?: string; deletedAt?: string | null };
  const rows = ((await res.json())?.data?.tables?.children ?? []) as ServerChild[];
  if (getActiveAccount() !== account) return null; // another parent signed in while waiting
  const mine = rows.filter((r) => r.ownerId === myId);
  const removedHere = new Set(getRemovedChildren());
  dropChildren(mine.filter((r) => r.deletedAt).map((r) => r._id)); // removed on another device
  adoptChildren(mine.filter((r) => !r.deletedAt && !removedHere.has(r._id)).map((r) => r._id));
  const here = new Set(loadChildren().map((c) => c.id));
  const missing = mine
    .filter((r) => !r.deletedAt && !here.has(r._id) && !removedHere.has(r._id))
    .map((r): ChildProfile => ({
      id: r._id,
      name: r.name,
      age: r.age,
      diagnoses: r.diagnoses ?? [],
      allowedTags: defaultTags,
      enrolledAt: Date.now(),
      stars: 0,
      badges: [],
      photoUrl: r.photoUrl,
    }));
  if (missing.length) saveChildren([...loadChildren(), ...missing]);
  return new Map(mine.filter((r) => !r.deletedAt).map((r) => [r._id, r.clientUpdatedAt]));
}

// ---------- receiving (admin panel -> app) ----------

type ServerTemplate = {
  name: string;
  active: boolean;
  source?: string;
  editedByAdmin?: boolean;
  nameTranslations?: Record<string, string>;
  words: { label: string; phrase?: string; emoji?: string; imageUri?: string; color?: string; verbFormTag?: string; translations?: Record<string, string> }[];
};
type ServerVerb = {
  base: string;
  emoji?: string;
  active: boolean;
  source?: string;
  editedByAdmin?: boolean;
  forms: Record<"first" | "s_es" | "second" | "third" | "fourth", { text: string; translations?: Record<string, string> }>;
};

const same = (a: string, b: string) => {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return x === y || (canonicalWordEn(a) || a).trim().toLowerCase() === (canonicalWordEn(b) || b).trim().toLowerCase();
};

/** "Food / Drinks" -> the local folder, created when the admin made a new one. */
function folderForPath(parts: string[], create: boolean): CustomCategory | undefined {
  let level = topLevelCategories();
  let found: CustomCategory | undefined;
  for (const name of parts) {
    let next = level.find((c) => same(c.name, name));
    if (!next) {
      if (!create) return undefined;
      next = createBlankCategory({ name, parentCategoryId: found?.id ?? null });
    }
    found = next;
    level = childCategories(next.id);
  }
  return found ? getCategory(found.id) : undefined;
}

function applyTemplates(templates: ServerTemplate[]) {
  for (const t of templates) {
    // the app's own folders are already on the device; only admin-made or admin-edited ones are merged
    if (!t.active || (t.source === "app" && !t.editedByAdmin)) continue;
    const parts = t.name.split(" / ").map((p) => p.trim()).filter(Boolean);
    // Arabic / Urdu made by the admin panel, so these words show in the child's language
    if (parts.length) registerTranslations(parts[parts.length - 1], t.nameTranslations);
    (t.words || []).forEach((w) => registerTranslations(w.label, w.translations));
    const folder = folderForPath(parts, t.source !== "app");
    if (!folder) continue;
    const missing = (t.words || []).filter(
      (w) => w.label?.trim() && !folder.words.some((lw) => same(lw.label, w.label)) && !isDeletedWord(folder.id, w.label),
    );
    if (missing.length === 0) continue;
    addWordsBulk(
      folder.id,
      missing.map((w) => ({
        label: w.label,
        phrase: w.phrase || w.label,
        emoji: w.emoji,
        imageUri: w.imageUri,
        color: w.color,
        size: "md" as const,
        useTextToSpeech: true,
        verbFormTag: w.verbFormTag ? FORM_FROM_SERVER[w.verbFormTag] : undefined,
        isCustom: true,
      })),
    );
  }
}

function toVerbForms(v: ServerVerb): VerbForms {
  const lower = (s?: string) => (s || "").trim().toLowerCase();
  return {
    base: lower(v.forms.first?.text) || lower(v.base),
    past: lower(v.forms.second?.text),
    participle: lower(v.forms.third?.text),
    continuous: lower(v.forms.fourth?.text),
    emoji: v.emoji || "⚡",
  };
}

function applyVerbs(verbs: ServerVerb[]) {
  verbs
    .filter((v) => v.active && (v.source !== "app" || v.editedByAdmin))
    .forEach((v) => Object.values(v.forms || {}).forEach((f) => f?.text && registerTranslations(f.text, f.translations)));
  const adminVerbs = verbs.filter((v) => v.active && v.base && (v.source !== "app" || v.editedByAdmin)).map(toVerbForms).filter((v) => v.past && v.participle && v.continuous);
  if (adminVerbs.length === 0) return adminVerbs;
  registerVerbForms(adminVerbs);
  const actions = topLevelCategories().find((c) => same(c.name, "Actions"));
  for (const vf of adminVerbs) {
    const letter = vf.base[0]?.toUpperCase();
    const folder = actions && childCategories(actions.id).find((c) => same(c.name, `Verbs ${letter}`));
    if (!folder) continue;
    if (folder.words.some((w) => same(w.label, vf.base) || same(w.label, sFormOf(vf.base)))) continue;
    if (isDeletedWord(folder.id, vf.base, "1st")) continue;
    addWord(folder.id, { label: vf.base.charAt(0).toUpperCase() + vf.base.slice(1), emoji: vf.emoji, verbForms: vf, useTextToSpeech: true });
  }
  return adminVerbs;
}

async function pullContent(): Promise<void> {
  const since = await AsyncStorage.getItem(CONTENT_SINCE_KEY);
  const res = await authFetch(`/api/v1/content/updates${since ? `?since=${encodeURIComponent(since)}` : ""}`);
  if (!res.ok) return;
  const json = await res.json();
  const data = json.data as { syncedAt: string; templates: ServerTemplate[]; verbs: ServerVerb[] } | undefined;
  if (!data) return;
  await ensureCategoriesLoaded();
  applyTemplates(data.templates ?? []);
  const verbs = applyVerbs(data.verbs ?? []);
  if (verbs.length) {
    const known = await readJson<VerbForms[]>(ADMIN_VERBS_KEY, []);
    const merged = [...known.filter((k) => !verbs.some((v) => v.base === k.base)), ...verbs];
    await AsyncStorage.setItem(ADMIN_VERBS_KEY, JSON.stringify(merged));
  }
  await AsyncStorage.setItem(CONTENT_SINCE_KEY, data.syncedAt);
}

// ---------- scheduling ----------

async function syncOnce(): Promise<void> {
  if (!(await checkServerHealth())) return;
  const ready = await ensureSignedIn();
  // the app is open but the session is gone (renewal was refused): only the parent can fix that
  if (!(await isSignedIn())) setNotice({ kind: "signin" });
  if (!ready) return;
  const onServer = await restoreAccountChildren();
  if (onServer) {
    await pushRemovals(onServer);
    await pushChanges(onServer);
  }
  await pullContent();
}

/** Run a sync now (or right after the one in progress). Never throws. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 20_000));
  running = Promise.race([syncOnce(), timeout])
    .catch((e) => console.warn("[cloud] sync deferred:", e instanceof Error ? e.message : e))
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        void syncNow();
      }
    });
  return running;
}

/** Register this device and sync basic profiles; board changes never trigger a cloud upload. */
export function startCloudConnect(): void {
  if (started) return;
  started = true;
  // admin verbs learned earlier are known even when offline
  readJson<VerbForms[]>(ADMIN_VERBS_KEY, []).then((list) => list.length && registerVerbForms(list));
  void syncNow();
  setInterval(() => void syncNow(), SYNC_EVERY_MS);
}
