/**
 * Supabase Client Initialization and Configuration for NETRA
 * 
 * Uses official @supabase/supabase-js with session persistence and
 * automatic integration with NETRA_API (src/backend-api.js).
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { SUPABASE_CONFIG } from "./config.js";

const LS_SUPABASE_KEY = "netra.supabase";
const LS_BACKEND_KEY = "netra.backend";

let clientInstance = null;
let currentConfig = null;

function readStorage(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch (e) {}
}

/**
 * Resolves current Supabase configuration from available sources:
 * 1. Runtime window.NETRA_ENV
 * 2. localStorage override ('netra.supabase')
 * 3. Legacy localStorage ('netra.backend')
 * 4. src/config.js
 */
export function getSupabaseConfig() {
  const env = (typeof window !== "undefined" && window.NETRA_ENV) || {};
  const stored = readStorage(LS_SUPABASE_KEY) || {};
  const backendStored = readStorage(LS_BACKEND_KEY) || {};

  const url = (
    SUPABASE_CONFIG.url ||
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    stored.url ||
    backendStored.url ||
    ""
  ).trim().replace(/\/+$/, "");

  const anonKey = (
    SUPABASE_CONFIG.anonKey ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    stored.anonKey ||
    backendStored.anonKey ||
    ""
  ).trim();

  const isConfigured = Boolean(
    url &&
    /^https?:\/\/.+/.test(url) &&
    !url.includes("your-project") &&
    anonKey &&
    anonKey.length > 20 &&
    !anonKey.includes("your-anon-key")
  );

  return { url, anonKey, isConfigured };
}

/**
 * Updates stored Supabase credentials
 */
export function setSupabaseCredentials({ url, anonKey }) {
  const cleanUrl = String(url || "").trim().replace(/\/+$/, "");
  const cleanKey = String(anonKey || "").trim();

  writeStorage(LS_SUPABASE_KEY, { url: cleanUrl, anonKey: cleanKey });

  // Also sync with backend-api localStorage if NETRA_API is loaded
  if (typeof window !== "undefined" && window.NETRA_API) {
    window.NETRA_API.setConfig({ url: cleanUrl, anonKey: cleanKey });
  }

  // Reset instance to recreate with new credentials
  clientInstance = null;
  currentConfig = null;
  return getSupabaseClient();
}

/**
 * Clears stored credentials
 */
export function clearSupabaseCredentials() {
  writeStorage(LS_SUPABASE_KEY, null);
  clientInstance = null;
  currentConfig = null;
}

/**
 * Returns the singleton Supabase client instance.
 * If credentials are not yet configured, returns null.
 */
export function getSupabaseClient() {
  const cfg = getSupabaseConfig();

  if (!cfg.isConfigured) {
    return null;
  }

  if (clientInstance && currentConfig && currentConfig.url === cfg.url && currentConfig.anonKey === cfg.anonKey) {
    return clientInstance;
  }

  try {
    const safeFetch = async (input, init) => {
      const targetUrl = typeof input === "string" ? input : (input?.url || "");
      const isRefresh = targetUrl.includes("/auth/v1/token") && targetUrl.includes("grant_type=refresh_token");
      try {
        const resp = await fetch(input, init);
        if (isRefresh && resp.status >= 500) {
          writeStorage("netra.auth.token", null);
          clientInstance?.auth?.stopAutoRefresh?.();
        }
        return resp;
      } catch (err) {
        if (isRefresh) {
          writeStorage("netra.auth.token", null);
          clientInstance?.auth?.stopAutoRefresh?.();
          return new Response(
            JSON.stringify({ error: "invalid_grant", error_description: "Session refresh unavailable." }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          );
        }
        throw err;
      }
    };

    clientInstance = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: "netra.auth.token",
        storage: window.localStorage,
      },
      global: {
        fetch: safeFetch,
      },
    });
    currentConfig = cfg;

    // Synchronize with NETRA_API
    if (typeof window !== "undefined" && window.NETRA_API) {
      window.NETRA_API.setConfig({ url: cfg.url, anonKey: cfg.anonKey });
    }

    return clientInstance;
  } catch (err) {
    console.error("Failed to initialize Supabase client:", err);
    return null;
  }
}

export default getSupabaseClient;
