/**
 * Authentication Service for NETRA
 * 
 * Provides secure authentication workflows using official Supabase Auth:
 * - signUp, signIn, signOut, resetPasswordForEmail, updatePassword
 * - session monitoring, token synchronization with NETRA_API
 * - user profile retrieval and validation
 */

import { getSupabaseClient, getSupabaseConfig } from "./supabase-client.js";

let authStateListeners = [];
let cachedSession = null;
let cachedProfile = null;
let isInitialized = false;

/**
 * Validate password complexity:
 * - At least 8 characters
 * - Contains at least one lowercase letter
 * - Contains at least one uppercase letter
 * - Contains at least one digit or special character
 */
export function validatePassword(password) {
  const p = String(password || "");
  const errors = [];
  if (p.length < 8) errors.push("At least 8 characters");
  if (!/[a-z]/.test(p)) errors.push("One lowercase letter");
  if (!/[A-Z]/.test(p)) errors.push("One uppercase letter");
  if (!/[0-9\W]/.test(p)) errors.push("One number or special character");

  return {
    isValid: errors.length === 0,
    errors,
    score: Math.min(4, (p.length >= 8 ? 1 : 0) + (/[a-z]/.test(p) ? 1 : 0) + (/[A-Z]/.test(p) ? 1 : 0) + (/[0-9\W]/.test(p) ? 1 : 0)),
  };
}

/**
 * Maps Supabase Auth errors to human-friendly messages
 */
export function formatAuthError(error) {
  if (!error) return "An unexpected error occurred.";
  const msg = error.message || String(error);
  const lower = msg.toLowerCase();

  if (lower.includes("auth session missing") || lower.includes("session missing")) {
    return "No active password reset session found. Please request a new recovery link.";
  }
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) {
    return "Invalid email address or password. Please verify and try again.";
  }
  if (lower.includes("user already registered") || lower.includes("email already in use")) {
    return "An account with this email address already exists. Please sign in instead.";
  }
  if (lower.includes("email not confirmed")) {
    return "Your email address has not been confirmed yet. Please check your inbox for the activation link.";
  }
  if (lower.includes("password should be at least") || lower.includes("weak_password")) {
    return "Password does not meet security requirements. It must be at least 8 characters and include uppercase, lowercase, and numeric/symbol characters.";
  }
  if (lower.includes("rate limit") || lower.includes("over_email_send_rate_limit")) {
    return "Too many requests. For security reasons, please wait a moment before trying again.";
  }
  if (lower.includes("network") || lower.includes("fetch")) {
    return "Could not connect to authentication server. Please check your internet connection.";
  }
  if (lower.includes("token has expired") || lower.includes("recovery link is invalid") || lower.includes("otp expired")) {
    return "The password reset link has expired or has already been used. Please request a new one.";
  }

  return msg;
}

/**
 * Initializes authentication listeners and detects current session
 */
export async function initAuth() {
  if (isInitialized) return cachedSession;
  isInitialized = true;

  const client = getSupabaseClient();
  if (!client) {
    return null;
  }

  try {
    // 1. Detect tokens directly in URL if opened from Supabase email link
    const hash = window.location.hash || "";
    const search = window.location.search || "";

    // Hash tokens (implicit flow: #access_token=...&refresh_token=...&type=recovery)
    if (hash.includes("access_token=")) {
      try {
        const hashClean = hash.replace(/^[#\/]+/, "");
        const hashParams = new URLSearchParams(hashClean);
        const access_token = hashParams.get("access_token");
        const refresh_token = hashParams.get("refresh_token") || "";
        if (access_token) {
          const { data, error } = await client.auth.setSession({ access_token, refresh_token });
          if (!error && data?.session) {
            cachedSession = data.session;
          }
        }
      } catch (e) {
        console.warn("Hash auth parse error:", e);
      }
    }

    // Query tokens (?code=... or ?token_hash=...&type=recovery)
    if (search.includes("code=")) {
      try {
        const queryParams = new URLSearchParams(search);
        const code = queryParams.get("code");
        if (code) {
          const { data, error } = await client.auth.exchangeCodeForSession(code);
          if (!error && data?.session) {
            cachedSession = data.session;
          }
        }
      } catch (e) {
        console.warn("PKCE auth exchange error:", e);
      }
    } else if (search.includes("token_hash=")) {
      try {
        const queryParams = new URLSearchParams(search);
        const token_hash = queryParams.get("token_hash");
        const type = queryParams.get("type") || "recovery";
        if (token_hash) {
          const { data, error } = await client.auth.verifyOtp({ token_hash, type });
          if (!error && data?.session) {
            cachedSession = data.session;
          }
        }
      } catch (e) {
        console.warn("Token hash verify error:", e);
      }
    }

    // 2. Fallback to existing session from storage if not set from URL
    if (!cachedSession) {
      const { data, error } = await client.auth.getSession();
      if (error) {
        try { window.localStorage.removeItem("netra.auth.token"); } catch {}
        client.auth.stopAutoRefresh?.();
      } else if (data && data.session) {
        cachedSession = data.session;
      }
    }

    if (cachedSession) {
      syncBackendApi(cachedSession);
      fetchUserProfile(cachedSession.user.id).catch(() => {});
    }

    // 3. Subscribe to auth state changes
    client.auth.onAuthStateChange(async (event, session) => {
      cachedSession = session;
      syncBackendApi(session);

      if (session && session.user) {
        await fetchUserProfile(session.user.id);
      } else {
        cachedProfile = null;
      }

      notifyListeners(event, session);
    });

    return cachedSession;
  } catch (err) {
    console.warn("Auth initialization warning:", err);
    return null;
  }
}

/**
 * Keep NETRA_API configured with current JWT
 */
function syncBackendApi(session) {
  if (typeof window !== "undefined" && window.NETRA_API) {
    const cfg = getSupabaseConfig();
    window.NETRA_API.setConfig({
      url: cfg.url,
      anonKey: cfg.anonKey,
      jwt: session ? session.access_token : "",
      userId: session && session.user ? session.user.id : "",
    });
  }
}

function notifyListeners(event, session) {
  for (const listener of authStateListeners) {
    try {
      listener(event, session, cachedProfile);
    } catch (e) {
      console.error("Auth listener error:", e);
    }
  }
}

/**
 * Register listener for auth state changes
 */
export function onAuthStateChange(callback) {
  if (typeof callback !== "function") return () => {};
  authStateListeners.push(callback);
  return () => {
    authStateListeners = authStateListeners.filter((cb) => cb !== callback);
  };
}

/**
 * Register a new user with Supabase Auth
 */
export async function signUp({ email, password, fullName }) {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase is not configured. Please configure your project URL and Anon Key first.");
  }

  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanName = String(fullName || "").trim();

  const pwCheck = validatePassword(password);
  if (!pwCheck.isValid) {
    throw new Error(pwCheck.errors.join(", "));
  }

  const { data, error } = await client.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: cleanName,
      },
      emailRedirectTo: window.location.origin + window.location.pathname,
    },
  });

  if (error) {
    throw new Error(formatAuthError(error));
  }

  if (data.session) {
    cachedSession = data.session;
    syncBackendApi(cachedSession);
  }

  return {
    user: data.user,
    session: data.session,
    requiresConfirmation: !data.session,
  };
}

/**
 * Authenticate with email & password
 */
export async function signIn({ email, password, rememberMe = true }) {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase is not configured. Please configure your project URL and Anon Key first.");
  }

  const cleanEmail = String(email || "").trim().toLowerCase();

  const { data, error } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    throw new Error(formatAuthError(error));
  }

  cachedSession = data.session;
  syncBackendApi(cachedSession);

  if (data.user) {
    await fetchUserProfile(data.user.id);
  }

  return {
    user: data.user,
    session: data.session,
  };
}

/**
 * Sign out the current user
 */
export async function signOut() {
  const client = getSupabaseClient();
  if (client) {
    try {
      await client.auth.signOut();
    } catch (e) {
      console.warn("Sign out warning:", e);
    }
  }

  cachedSession = null;
  cachedProfile = null;
  syncBackendApi(null);
  notifyListeners("SIGNED_OUT", null);
  return true;
}

/**
 * Send password reset email
 */
export async function resetPasswordForEmail(email) {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase is not configured. Please configure your project URL and Anon Key first.");
  }

  const cleanEmail = String(email || "").trim().toLowerCase();
  const redirectUrl = window.location.origin + window.location.pathname;

  const { error } = await client.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo: redirectUrl,
  });

  if (error) {
    throw new Error(formatAuthError(error));
  }

  return true;
}

/**
 * Update user password after recovery link click
 */
export async function updatePassword(newPassword) {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase is not configured. Please configure your project URL and Anon Key first.");
  }

  const pwCheck = validatePassword(newPassword);
  if (!pwCheck.isValid) {
    throw new Error(pwCheck.errors.join(", "));
  }

  const { data, error } = await client.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    throw new Error(formatAuthError(error));
  }

  return data.user;
}

let userProfilesUnavailable =
  typeof sessionStorage !== "undefined" && sessionStorage.getItem("netra.user_profiles_unavailable") === "1";

/**
 * Fetch profile from `public.user_profiles`
 */
export async function fetchUserProfile(userId) {
  if (!userId) return null;
  const client = getSupabaseClient();
  if (!client) return null;

  if (!userProfilesUnavailable) {
    try {
      const { data, error, status } = await client
        .from("user_profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      if (!error && data) {
        cachedProfile = data;
        return data;
      }

      // If table exists but this user has no profile row yet, initialize a viewer profile
      if (!error && !data) {
        const user = cachedSession ? cachedSession.user : null;
        const seed = {
          id: userId,
          full_name: (user && user.user_metadata && user.user_metadata.full_name) || "Investigator",
          email: (user && user.email) || null,
          role: "viewer",
        };
        const { data: inserted, error: insertErr } = await client
          .from("user_profiles")
          .upsert(seed, { onConflict: "id" })
          .select("*")
          .maybeSingle();
        if (!insertErr && inserted) {
          cachedProfile = inserted;
          return inserted;
        }
      }

      if (
        status === 404 ||
        (error && (error.code === "PGRST205" || error.code === "42P01" || String(error.message || "").includes("user_profiles")))
      ) {
        userProfilesUnavailable = true;
        if (typeof sessionStorage !== "undefined") {
          sessionStorage.setItem("netra.user_profiles_unavailable", "1");
        }
      }
    } catch (e) {
      // Graceful fallback if user_profiles table hasn't been migrated yet
    }
  }

  // Fallback to metadata on auth user
  const user = cachedSession ? cachedSession.user : null;
  cachedProfile = {
    id: userId,
    role: "viewer",
    full_name: (user && user.user_metadata && user.user_metadata.full_name) || "Investigator",
  };
  return cachedProfile;
}

/**
 * Get current session synchronously
 */
export function getCurrentSession() {
  return cachedSession;
}

/**
 * Get current user
 */
export function getCurrentUser() {
  return cachedSession ? cachedSession.user : null;
}

/**
 * Get cached profile
 */
export function getCurrentProfile() {
  return cachedProfile;
}

/**
 * Check if user is authenticated
 */
export function isAuthenticated() {
  return Boolean(cachedSession && cachedSession.user);
}

export default {
  initAuth,
  signUp,
  signIn,
  signOut,
  resetPasswordForEmail,
  updatePassword,
  getCurrentSession,
  getCurrentUser,
  getCurrentProfile,
  isAuthenticated,
  onAuthStateChange,
  validatePassword,
  formatAuthError,
};
