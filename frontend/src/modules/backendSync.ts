import AsyncStorage from "@react-native-async-storage/async-storage";
import { NativeModules, Platform } from "react-native";
import { cloudProfile } from "./cloudProfiles";
import { PARENT_KEY } from "./storage";
import type { ChildProfile } from "../types";

const sourceCode = __DEV__ && Platform.OS !== "web" ? NativeModules.SourceCode : undefined;
const scriptUrl: string | undefined = sourceCode?.getConstants?.().scriptURL ?? sourceCode?.scriptURL;
const metroOrigin = __DEV__ && Platform.OS === "web" && typeof window !== "undefined"
  ? window.location.origin
  : scriptUrl?.match(/^(https?:\/\/[^/]+)/)?.[1];

export const BACKEND_URL = metroOrigin
  ? `${metroOrigin}/angel-talk-backend`
  : process.env.EXPO_PUBLIC_BACKEND_URL || "http://localhost:4000";

const ACCESS_TOKEN_KEY = "angeltalk_access_token";
const REFRESH_TOKEN_KEY = "angeltalk_refresh_token";
const PIN_TOKEN_KEY = "angeltalk_pin_token";
/** set only by the parent sign-up / sign-in screen */

export interface SyncStatus {
  isSyncing: boolean;
  lastSyncedAt: string | null;
  error: string | null;
  serverConnected: boolean;
}

let syncStatus: SyncStatus = {
  isSyncing: false,
  lastSyncedAt: null,
  error: null,
  serverConnected: false,
};

type SyncListener = (status: SyncStatus) => void;
const syncListeners = new Set<SyncListener>();

function emitStatus() {
  syncListeners.forEach((listener) => {
    try {
      listener({ ...syncStatus });
    } catch {
      /* ignore */
    }
  });
}

export function subscribeSyncStatus(fn: SyncListener): () => void {
  syncListeners.add(fn);
  fn({ ...syncStatus });
  return () => {
    syncListeners.delete(fn);
  };
}

export async function getAccessToken(): Promise<string | null> {
  return AsyncStorage.getItem(ACCESS_TOKEN_KEY);
}

export async function setTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    AsyncStorage.setItem(ACCESS_TOKEN_KEY, accessToken),
    AsyncStorage.setItem(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

export async function clearTokens(): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(ACCESS_TOKEN_KEY),
    AsyncStorage.removeItem(REFRESH_TOKEN_KEY),
    AsyncStorage.removeItem(PIN_TOKEN_KEY),
    AsyncStorage.removeItem(PARENT_KEY),
    AsyncStorage.removeItem("angeltalk_child_limit"),
  ]);
}

/**
 * Checks server reachability
 */
export async function checkServerHealth(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${BACKEND_URL}/health`, { signal: controller.signal });
    clearTimeout(timer);
    const ok = res.ok;
    syncStatus.serverConnected = ok;
    emitStatus();
    return ok;
  } catch {
    syncStatus.serverConnected = false;
    emitStatus();
    return false;
  }
}

let renewing: Promise<string | null> | null = null;

/**
 * A new access token in place of the expired one, or null when that is not possible.
 * Only one renewal runs at a time: the server takes a refresh token used twice for a stolen one
 * and signs the parent out on every device.
 */
async function renewAccessToken(expired: string): Promise<string | null> {
  renewing ??= (async () => {
    const renew = async (): Promise<string | null> => {
      // another request (or another browser tab) may have renewed it already
      const current = await getAccessToken();
      if (current && current !== expired) return current;
      const refreshToken = await AsyncStorage.getItem(REFRESH_TOKEN_KEY);
      if (!refreshToken) return null;
      const res = await fetch(`${BACKEND_URL}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        // only a real "no" ends the session; a busy or broken server does not
        if (res.status === 401 || res.status === 403) await clearTokens();
        return null;
      }
      const data = (await res.json())?.data;
      if (!data?.accessToken || !data?.refreshToken) return null;
      await setTokens(data.accessToken, data.refreshToken);
      return data.accessToken as string;
    };
    const locks = Platform.OS === "web" && typeof navigator !== "undefined" ? navigator.locks : undefined;
    return locks ? await locks.request("angeltalk-renew-session", renew) : await renew();
  })()
    .catch(() => null) // offline: keep the session and try again later
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

/**
 * Standard fetch with auth header & automatic token refresh
 */
export async function authFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const pinToken = await AsyncStorage.getItem(PIN_TOKEN_KEY);
  if (pinToken) {
    headers.set("x-pin-token", pinToken);
  }

  const url = `${BACKEND_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
  let res = await fetch(url, { ...options, headers });

  // the access token lasts 15 minutes: get a new one and send the request again
  if (res.status === 401 && token) {
    const renewed = await renewAccessToken(token);
    if (renewed) {
      headers.set("Authorization", `Bearer ${renewed}`);
      res = await fetch(url, { ...options, headers });
    }
  }

  return res;
}

/** The server's own reason (e.g. "Password must contain at least one number"), never a raw status code. */
function serverMessage(json: { message?: string; issues?: { message?: string }[] } | null, fallback: string): string {
  const first = json?.issues?.find((i) => i?.message)?.message;
  return first || json?.message || fallback;
}

/** fetch that never hangs and says plainly when the server cannot be reached */
async function postJson(path: string, body: unknown): Promise<{ res: Response; json: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${BACKEND_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    return { res, json };
  } catch {
    throw new Error("Cannot reach the Angel Talk server. Check your internet connection and try again.");
  } finally {
    clearTimeout(timer);
  }
}

async function saveAuthSession(res: Response, json: any, fallback: string) {
  if (!res.ok) throw new Error(serverMessage(json, fallback));
  const data = json?.data;
  if (typeof data?.accessToken !== "string" || !data.accessToken ||
      typeof data?.refreshToken !== "string" || !data.refreshToken) {
    const isMetroPage = __DEV__ && metroOrigin && res.headers.get("content-type")?.includes("text/html");
    if (isMetroPage) {
      throw new Error("This Expo session cannot reach the Angel Talk API. Reopen the updated Expo project and try again.");
    }
    throw new Error("The Angel Talk server returned an unexpected response. Please try again.");
  }
  await setTokens(data.accessToken, data.refreshToken);
  await rememberChildLimit(data.user?.childLimit);
  return data;
}

/**
 * True only when a parent signed up / signed in on the sign-in screen.
 * Older versions signed every install into a hidden automatic account; those tokens do not count
 * (they are cleared here, so the parent is asked to create a real account).
 */
export async function isSignedIn(): Promise<boolean> {
  const [parent, refresh] = await Promise.all([AsyncStorage.getItem(PARENT_KEY), AsyncStorage.getItem(REFRESH_TOKEN_KEY)]);
  if (parent && refresh) return true;
  if (refresh && !parent) await clearTokens();
  return false;
}

/** Remember that a real parent account (not a hidden automatic one) is signed in on this phone. */
export async function markParentSignedIn(email: string): Promise<void> {
  await AsyncStorage.setItem(PARENT_KEY, email);
}

/** The signed-in parent's email, or null. */
export async function signedInParentEmail(): Promise<string | null> {
  return AsyncStorage.getItem(PARENT_KEY);
}

/** Sign out on this phone (the server forgets this session too, when it can be reached). */
export async function backendLogout(): Promise<void> {
  const refreshToken = await AsyncStorage.getItem(REFRESH_TOKEN_KEY);
  if (refreshToken) await postJson("/api/v1/auth/logout", { refreshToken }).catch(() => undefined);
  await clearTokens();
}

/** Permanently deletes the parent's account on the server, then signs out here. */
export async function backendDeleteAccount(): Promise<void> {
  const res = await authFetch("/api/v1/auth/me", { method: "DELETE" });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new Error(serverMessage(json, "Could not delete the account. Please try again."));
  }
  await clearTokens();
}

/**
 * Register account with backend
 */
export async function backendRegister(data: {
  email: string;
  password: string;
  fullName: string;
  role?: string;
  pin?: string;
  country?: string;
  childLimit?: number;
  phoneNumber?: string;
  termsAccepted?: boolean;
}) {
  const { res, json } = await postJson("/api/v1/auth/register", data);
  return saveAuthSession(res, json, "Registration failed");
}

// ---------- number of children the parent chose ----------

const CHILD_LIMIT_KEY = "angeltalk_child_limit";

async function rememberChildLimit(limit: unknown): Promise<void> {
  if (typeof limit === "number" && limit > 0) await AsyncStorage.setItem(CHILD_LIMIT_KEY, String(limit));
  else await AsyncStorage.removeItem(CHILD_LIMIT_KEY);
}

/** How many children may use the app on this account (null = no limit, e.g. older accounts). */
export async function getChildLimit(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(CHILD_LIMIT_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Parent changes the number of children in Settings; the server checks it is not below the children already added. */
export async function updateChildLimit(childLimit: number): Promise<number> {
  const res = await authFetch("/api/v1/auth/me/child-limit", { method: "PATCH", body: JSON.stringify({ childLimit }) });
  const json = await res.json().catch(() => null);
  if (res.status === 401) throw new Error("Your sign-in has ended. Sign out and sign in again with the same email, then change the number.");
  if (!res.ok) throw new Error(serverMessage(json, "Could not change the number of children."));
  await rememberChildLimit(json?.data?.childLimit ?? childLimit);
  return json?.data?.childLimit ?? childLimit;
}

/** Refresh the saved limit from the server (it can be changed on another device). Quietly does nothing offline. */
export async function refreshChildLimit(): Promise<void> {
  try {
    const res = await authFetch("/api/v1/auth/me");
    if (!res.ok) return;
    const json = await res.json();
    await rememberChildLimit(json?.data?.user?.childLimit);
  } catch {
    /* offline: keep the saved one */
  }
}

/**
 * Sign In with backend
 */
export async function backendLogin(email: string, pass: string) {
  const { res, json } = await postJson("/api/v1/auth/login", {
    email,
    password: pass,
    platform: Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web",
  });
  return saveAuthSession(res, json, "Sign in failed");
}

/** Emails a 6-digit code to the parent (the server answers the same when the email has no account). */
export async function backendForgotPassword(email: string, language: string): Promise<string | undefined> {
  const { res, json } = await postJson("/api/v1/auth/forgot-password", { email, language });
  if (!res.ok) throw new Error(serverMessage(json, "Could not send the code. Please try again."));
  // only a development server without an email account answers with the code itself
  return json?.data?.developmentCode;
}

/** Sets a new password with the emailed code. */
export async function backendResetPassword(email: string, code: string, newPassword: string): Promise<void> {
  const { res, json } = await postJson("/api/v1/auth/reset-password", { email, code, newPassword });
  if (!res.ok) throw new Error(serverMessage(json, "Could not change the password. Please try again."));
}

/** Kept for older callers; private boards are never uploaded or pulled. */
export async function syncBidirectional(): Promise<{ pushed: number; pulled: number }> {
  const { syncNow } = await import("./cloudConnect");
  await syncNow();
  return { pushed: 0, pulled: 0 };
}

/** Only the basic profile is eligible for the central users/children directory. */
export async function syncChildBioData(child: ChildProfile): Promise<void> {
  if (!(await getAccessToken())) return;
  try {
    await authFetch("/api/v1/sync/push", {
      method: "POST",
      body: JSON.stringify({ mutations: [{
        table: "children", id: child.id, action: "UPSERT",
        clientUpdatedAt: new Date().toISOString(), data: cloudProfile(child),
      }] }),
    });
  } catch (error) {
    console.warn("Profile sync deferred:", error);
  }
}
