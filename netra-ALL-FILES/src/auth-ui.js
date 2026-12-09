/**
 * Authentication UI Component for NETRA
 * 
 * Provides responsive, tactical styled views matching NETRA design system:
 * - Login View
 * - Sign Up View
 * - Forgot Password View
 * - Reset Password View
 * - Supabase Connection Setup Dialog
 * - User Profile & Header Auth Status
 */

import {
  signIn,
  signUp,
  signOut,
  resetPasswordForEmail,
  updatePassword,
  validatePassword,
  formatAuthError,
  getCurrentUser,
  getCurrentProfile,
  isAuthenticated,
} from "./auth.js";
import { getSupabaseConfig, setSupabaseCredentials } from "./supabase-client.js";
import { isLight, toggleTheme } from "./theme.js";

const $ = (id) => document.getElementById(id);

let onAuthSuccessCallback = null;
let currentReturnTo = "overview";

export function setReturnTo(viewId) {
  if (viewId && !["login", "signup", "forgot-password", "reset-password"].includes(viewId)) {
    currentReturnTo = viewId;
  }
}

export function getReturnTo() {
  return currentReturnTo || "overview";
}

export function registerAuthSuccessHandler(cb) {
  onAuthSuccessCallback = cb;
}

/**
 * Escapes HTML characters safely
 */
function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Generates the perspective modern architectural building SVG matching the reference layout
 */
function getAuthArchitectureSvg() {
  return `
    <svg class="authArchSvg" viewBox="0 0 900 1000" preserveAspectRatio="xMaxYMid slice" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="facadeGrad1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--panel3)" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="var(--panel)" stop-opacity="0.96"/>
        </linearGradient>
        <linearGradient id="facadeGrad2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--line2)" stop-opacity="0.65"/>
          <stop offset="100%" stop-color="var(--panel2)" stop-opacity="0.92"/>
        </linearGradient>
        <linearGradient id="glassGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.25"/>
          <stop offset="100%" stop-color="var(--sunken)" stop-opacity="0.85"/>
        </linearGradient>
        <pattern id="louverMesh" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--line2)" stroke-width="1.2" opacity="0.65"/>
        </pattern>
        <pattern id="dotScreen" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="1.2" fill="var(--muted)" opacity="0.45"/>
        </pattern>
      </defs>

      <!-- Main Building Silhouette (Dramatic Perspective) -->
      <polygon points="380,20 780,110 880,1000 320,1000" fill="url(#facadeGrad1)" stroke="var(--line2)" stroke-width="1.5"/>

      <!-- Angled Balcony Bay 1 (Upper) -->
      <polygon points="440,80 720,160 700,320 410,240" fill="url(#facadeGrad2)" stroke="var(--line)" stroke-width="1"/>
      <polygon points="410,240 500,220 500,340 400,360" fill="url(#glassGrad)"/>
      <polygon points="500,220 700,270 690,400 485,350" fill="url(#louverMesh)" stroke="var(--line2)" stroke-width="1"/>

      <!-- Window Glass Sections -->
      <polygon points="420,120 480,110 480,220 415,230" fill="url(#glassGrad)"/>
      <polygon points="495,115 580,135 575,240 490,225" fill="var(--sunken)" opacity="0.7"/>
      <polygon points="590,140 680,165 675,270 585,245" fill="url(#dotScreen)"/>

      <!-- Angled Balcony Bay 2 (Mid-Level) -->
      <polygon points="380,310 680,390 650,560 340,480" fill="url(#facadeGrad1)" stroke="var(--line2)" stroke-width="1.5"/>
      <polygon points="340,480 440,450 440,590 330,620" fill="url(#glassGrad)"/>
      <polygon points="440,450 650,510 630,650 420,590" fill="url(#louverMesh)" stroke="var(--line2)" stroke-width="1"/>

      <!-- Balustrade Railings and Balconies -->
      <line x1="335" y1="480" x2="640" y2="560" stroke="var(--accent)" stroke-width="2" opacity="0.75"/>
      <line x1="330" y1="520" x2="630" y2="600" stroke="var(--line)" stroke-width="1.5"/>
      <line x1="325" y1="560" x2="620" y2="640" stroke="var(--line)" stroke-width="1.5"/>

      <!-- Vertical Mullions -->
      <line x1="440" y1="450" x2="440" y2="590" stroke="var(--line2)" stroke-width="2"/>
      <line x1="510" y1="470" x2="510" y2="610" stroke="var(--line2)" stroke-width="1.5"/>
      <line x1="580" y1="490" x2="580" y2="630" stroke="var(--line2)" stroke-width="1.5"/>

      <!-- Angled Balcony Bay 3 (Lower Floor) -->
      <polygon points="310,560 620,640 580,840 260,760" fill="url(#facadeGrad2)" stroke="var(--line2)" stroke-width="1.5"/>
      <polygon points="260,760 360,730 360,890 250,920" fill="url(#glassGrad)"/>
      <polygon points="360,730 580,790 560,950 340,890" fill="url(#louverMesh)" stroke="var(--line2)" stroke-width="1"/>

      <!-- Lower Balustrade details -->
      <line x1="260" y1="760" x2="580" y2="840" stroke="var(--accent)" stroke-width="2" opacity="0.6"/>
      <line x1="255" y1="800" x2="570" y2="880" stroke="var(--line)" stroke-width="1.5"/>

      <!-- Perspective Structural Facet Angles -->
      <polygon points="700,160 840,110 820,380 680,410" fill="var(--panel2)" opacity="0.8" stroke="var(--line)"/>
      <polygon points="680,410 820,380 800,680 650,710" fill="var(--sunken)" opacity="0.75" stroke="var(--line)"/>

      <!-- Tactical Status Sensor Beacons -->
      <circle cx="440" cy="80" r="3.5" fill="var(--accent)" filter="drop-shadow(0 0 6px var(--accent))"/>
      <circle cx="720" cy="160" r="3" fill="var(--olive)" filter="drop-shadow(0 0 5px var(--olive))"/>
      <circle cx="380" cy="310" r="3.5" fill="var(--accent)" filter="drop-shadow(0 0 6px var(--accent))"/>
      <circle cx="310" cy="560" r="3.5" fill="var(--accent)" filter="drop-shadow(0 0 6px var(--accent))"/>
    </svg>
  `;
}

/**
 * Common Auth Shell Frame containing Top Branding, Theme Toggle, and Right Architectural Graphic
 */
function renderAuthFrame(container, cardInnerHtml, belowCardHtml = "") {
  container.innerHTML = `
    <!-- Top Left Branding (Horizon / NETRA style) -->
    <div class="authBrandTop">
      <div class="authLogoMark">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 21V7L10 3V21"/>
          <path d="M14 21V9L21 5V21"/>
          <path d="M10 13H14"/>
        </svg>
      </div>
      <div>
        <div class="authBrandTitle">NETRA</div>
        <div class="authBrandSub">INTELLIGENCE SUITE</div>
      </div>
    </div>

    <!-- Top Right Theme Switcher -->
    <div class="authTopActions">
      <button class="authThemeBtn" id="authGatewayThemeBtn" title="Toggle Theme" aria-label="Toggle theme">☀️</button>
    </div>

    <!-- Right Side Perspective Architectural Graphic -->
    <div class="authArchitecturalBg" aria-hidden="true">
      ${getAuthArchitectureSvg()}
    </div>

    <!-- Left Aligned Floating Card Container -->
    <div class="authContainer">
      <div class="authCardWrap">
        <div class="authCard">
          ${cardInnerHtml}
        </div>
        ${belowCardHtml ? `<div class="authBelowText">${belowCardHtml}</div>` : ""}
      </div>
    </div>
  `;

  // Attach theme switcher
  const btn = $("authGatewayThemeBtn");
  if (btn) {
    const isL = isLight();
    btn.innerHTML = isL ? "🌙" : "☀️";
    btn.title = isL ? "Switch to Dark Theme" : "Switch to Light Theme";
    btn.onclick = () => {
      toggleTheme();
      const nowLight = isLight();
      btn.innerHTML = nowLight ? "🌙" : "☀️";
    };
  }
}

/**
 * Render the Login view HTML matching the Agent Login reference layout
 */
export function renderLoginView(container, { returnTo = "overview", notice = "" } = {}) {
  setReturnTo(returnTo);

  const cardInner = `
    <h1 class="authCardTitle">Agent Login</h1>
    <p class="authCardSubtitle">Please enter your details</p>

    ${notice ? `
      <div class="authAlert info">
        <div class="alertIcon">ℹ️</div>
        <div class="alertContent">${esc(notice)}</div>
      </div>
    ` : ""}

    <div id="loginAlert" class="authAlert danger hidden">
      <div class="alertIcon">⛔</div>
      <div class="alertContent" id="loginAlertText"></div>
    </div>

    <form id="loginForm" class="authForm" novalidate>
      <div class="formGroup">
        <label for="loginEmail" class="authFieldLabel">Email</label>
        <div class="inputWrapper">
          <input type="text" id="loginEmail" class="authFieldInput" placeholder="hacker@gmail.com" autocomplete="username email" required>
        </div>
        <div class="formError hidden" id="loginEmailErr"></div>
      </div>

      <div class="formGroup">
        <label for="loginPassword" class="authFieldLabel">Password</label>
        <div class="inputWrapper">
          <input type="password" id="loginPassword" class="authFieldInput" placeholder="********" autocomplete="current-password" required>
          <button type="button" class="pwToggleBtn" id="loginPwToggle" aria-label="Toggle password visibility">👁</button>
        </div>
        <div class="formError hidden" id="loginPwErr"></div>
      </div>

      <div class="authForgotRow">
        <a href="#view=forgot-password" class="authForgotLink" id="toForgotPwLink">Forgot password?</a>
      </div>

      <button type="submit" class="authSubmitBtn" id="loginSubmitBtn">
        <span class="btnText">Sign in</span>
        <span class="btnSpinner hidden"><i class="spin"></i> Signing in…</span>
      </button>
    </form>
  `;

  const belowCard = `Are you new? <a href="#view=signup" id="toSignupLink" class="authBelowLink">Create an Account</a>`;

  renderAuthFrame(container, cardInner, belowCard);

  // Bind password toggle
  setupPasswordToggle("loginPassword", "loginPwToggle");

  // Handle Form Submission
  const form = $("loginForm");
  const submitBtn = $("loginSubmitBtn");
  const alertBox = $("loginAlert");
  const alertText = $("loginAlertText");

  form.onsubmit = async (e) => {
    e.preventDefault();
    clearErrors(["loginEmailErr", "loginPwErr"], alertBox);

    const rawInput = $("loginEmail").value.trim();
    const password = $("loginPassword").value;

    let hasError = false;
    if (!rawInput) {
      showFieldError("loginEmailErr", "Please enter your username or email address.");
      hasError = true;
    }
    if (!password) {
      showFieldError("loginPwErr", "Please enter your password.");
      hasError = true;
    }
    if (hasError) return;

    // Support username or full email address
    const email = rawInput.includes("@") ? rawInput : rawInput + "@netra.gov.in";

    setLoading(submitBtn, true);
    try {
      await signIn({ email, password, rememberMe: true });
      if (onAuthSuccessCallback) {
        onAuthSuccessCallback(getReturnTo());
      }
    } catch (err) {
      alertText.textContent = formatAuthError(err);
      alertBox.classList.remove("hidden");
    } finally {
      setLoading(submitBtn, false);
    }
  };

  // Nav Links
  $("toSignupLink").onclick = (e) => {
    e.preventDefault();
    if (window.NETRA_NAV) window.NETRA_NAV("signup");
  };
  $("toForgotPwLink").onclick = (e) => {
    e.preventDefault();
    if (window.NETRA_NAV) window.NETRA_NAV("forgot-password");
  };
}

/**
 * Render the Sign Up view HTML
 */
export function renderSignupView(container) {
  const cardInner = `
    <h1 class="authCardTitle">Create Account</h1>
    <p class="authCardSubtitle">Register your investigator credentials</p>

    <div id="signupAlert" class="authAlert danger hidden">
      <div class="alertIcon">⛔</div>
      <div class="alertContent" id="signupAlertText"></div>
    </div>

    <div id="signupSuccessAlert" class="authAlert success hidden">
      <div class="alertIcon">✓</div>
      <div class="alertContent" id="signupSuccessText"></div>
    </div>

    <form id="signupForm" class="authForm" novalidate>
      <div class="formGroup">
        <label for="signupName" class="authFieldLabel">Full Name / Designation</label>
        <div class="inputWrapper">
          <input type="text" id="signupName" class="authFieldInput" placeholder="Insp. Rajesh Kumar" autocomplete="name" required>
        </div>
        <div class="formError hidden" id="signupNameErr"></div>
      </div>

      <div class="formGroup">
        <label for="signupEmail" class="authFieldLabel">Official Email Address</label>
        <div class="inputWrapper">
          <input type="email" id="signupEmail" class="authFieldInput" placeholder="investigator@agency.gov.in" autocomplete="email" required>
        </div>
        <div class="formError hidden" id="signupEmailErr"></div>
      </div>

      <div class="formGroup">
        <label for="signupPassword" class="authFieldLabel">Password</label>
        <div class="inputWrapper">
          <input type="password" id="signupPassword" class="authFieldInput" placeholder="Min. 8 characters" autocomplete="new-password" required>
          <button type="button" class="pwToggleBtn" id="signupPwToggle" aria-label="Toggle password visibility">👁</button>
        </div>
        <div class="pwRequirements" id="pwRequirements">
          <span class="pwReqItem" id="pwReqLen">Min 8 chars</span>
          <span class="pwReqItem" id="pwReqUpper">Uppercase</span>
          <span class="pwReqItem" id="pwReqLower">Lowercase</span>
          <span class="pwReqItem" id="pwReqNum">Number / Symbol</span>
        </div>
        <div class="formError hidden" id="signupPwErr"></div>
      </div>

      <div class="formGroup">
        <label for="signupConfirmPassword" class="authFieldLabel">Confirm Password</label>
        <div class="inputWrapper">
          <input type="password" id="signupConfirmPassword" class="authFieldInput" placeholder="Repeat password" autocomplete="new-password" required>
          <button type="button" class="pwToggleBtn" id="signupConfirmToggle" aria-label="Toggle password visibility">👁</button>
        </div>
        <div class="formError hidden" id="signupConfirmErr"></div>
      </div>

      <button type="submit" class="authSubmitBtn" id="signupSubmitBtn">
        <span class="btnText">Create Account</span>
        <span class="btnSpinner hidden"><i class="spin"></i> Creating Account…</span>
      </button>
    </form>
  `;

  const belowCard = `Already have an account? <a href="#view=login" id="toLoginLink" class="authBelowLink">Sign in</a>`;

  renderAuthFrame(container, cardInner, belowCard);

  setupPasswordToggle("signupPassword", "signupPwToggle");
  setupPasswordToggle("signupConfirmPassword", "signupConfirmToggle");

  // Interactive password criteria indicator
  const pwInput = $("signupPassword");
  pwInput.oninput = () => {
    const val = pwInput.value;
    updateReqItem("pwReqLen", val.length >= 8);
    updateReqItem("pwReqUpper", /[A-Z]/.test(val));
    updateReqItem("pwReqLower", /[a-z]/.test(val));
    updateReqItem("pwReqNum", /[0-9\W]/.test(val));
  };

  const form = $("signupForm");
  const submitBtn = $("signupSubmitBtn");
  const alertBox = $("signupAlert");
  const alertText = $("signupAlertText");
  const successBox = $("signupSuccessAlert");
  const successText = $("signupSuccessText");

  form.onsubmit = async (e) => {
    e.preventDefault();
    clearErrors(["signupNameErr", "signupEmailErr", "signupPwErr", "signupConfirmErr"], alertBox);
    successBox.classList.add("hidden");

    const fullName = $("signupName").value.trim();
    const email = $("signupEmail").value.trim();
    const password = $("signupPassword").value;
    const confirmPassword = $("signupConfirmPassword").value;

    let hasError = false;
    if (!fullName) {
      showFieldError("signupNameErr", "Full name is required.");
      hasError = true;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showFieldError("signupEmailErr", "Please enter a valid official email address.");
      hasError = true;
    }
    const pwCheck = validatePassword(password);
    if (!pwCheck.isValid) {
      showFieldError("signupPwErr", "Password requirements not met: " + pwCheck.errors.join(", "));
      hasError = true;
    }
    if (password !== confirmPassword) {
      showFieldError("signupConfirmErr", "Passwords do not match.");
      hasError = true;
    }
    if (hasError) return;

    setLoading(submitBtn, true);
    try {
      const res = await signUp({ email, password, fullName });
      if (res.requiresConfirmation) {
        successText.innerHTML = `
          <strong>Registration Submitted!</strong>
          <p>An activation confirmation link has been sent to <b>${esc(email)}</b>. Please check your email to activate your account before logging in.</p>
        `;
        successBox.classList.remove("hidden");
        form.reset();
      } else {
        if (onAuthSuccessCallback) {
          onAuthSuccessCallback(getReturnTo());
        }
      }
    } catch (err) {
      alertText.textContent = formatAuthError(err);
      alertBox.classList.remove("hidden");
    } finally {
      setLoading(submitBtn, false);
    }
  };

  $("toLoginLink").onclick = (e) => {
    e.preventDefault();
    if (window.NETRA_NAV) window.NETRA_NAV("login");
  };
}

/**
 * Render Forgot Password view HTML
 */
export function renderForgotPasswordView(container) {
  const cardInner = `
    <h1 class="authCardTitle">Reset Password</h1>
    <p class="authCardSubtitle">Enter your registered email address</p>

    <div id="forgotAlert" class="authAlert danger hidden">
      <div class="alertIcon">⛔</div>
      <div class="alertContent" id="forgotAlertText"></div>
    </div>

    <div id="forgotSuccessAlert" class="authAlert success hidden">
      <div class="alertIcon">✓</div>
      <div class="alertContent" id="forgotSuccessText"></div>
    </div>

    <form id="forgotForm" class="authForm" novalidate>
      <div class="formGroup">
        <label for="forgotEmail" class="authFieldLabel">Email Address</label>
        <div class="inputWrapper">
          <input type="email" id="forgotEmail" class="authFieldInput" placeholder="investigator@agency.gov.in" autocomplete="email" required>
        </div>
        <div class="formError hidden" id="forgotEmailErr"></div>
      </div>

      <button type="submit" class="authSubmitBtn" id="forgotSubmitBtn">
        <span class="btnText">Send Password Reset Link</span>
        <span class="btnSpinner hidden"><i class="spin"></i> Sending Request…</span>
      </button>
    </form>
  `;

  const belowCard = `Remember your password? <a href="#view=login" id="toLoginFromForgot" class="authBelowLink">Back to Sign in</a>`;

  renderAuthFrame(container, cardInner, belowCard);

  const form = $("forgotForm");
  const submitBtn = $("forgotSubmitBtn");
  const alertBox = $("forgotAlert");
  const alertText = $("forgotAlertText");
  const successBox = $("forgotSuccessAlert");
  const successText = $("forgotSuccessText");

  form.onsubmit = async (e) => {
    e.preventDefault();
    clearErrors(["forgotEmailErr"], alertBox);
    successBox.classList.add("hidden");

    const email = $("forgotEmail").value.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showFieldError("forgotEmailErr", "Please provide a valid email address.");
      return;
    }

    setLoading(submitBtn, true);
    try {
      await resetPasswordForEmail(email);
      successText.innerHTML = `
        <strong>Recovery Request Processed</strong>
        <p>If an account exists for <b>${esc(email)}</b>, a recovery email containing password reset instructions has been dispatched. Please check your inbox.</p>
      `;
      successBox.classList.remove("hidden");
      form.reset();
    } catch (err) {
      alertText.textContent = formatAuthError(err);
      alertBox.classList.remove("hidden");
    } finally {
      setLoading(submitBtn, false);
    }
  };

  $("toLoginFromForgot").onclick = (e) => {
    e.preventDefault();
    if (window.NETRA_NAV) window.NETRA_NAV("login");
  };
}

/**
 * Render Reset Password view HTML (when user opens recovery link)
 */
export function renderResetPasswordView(container) {
  const cardInner = `
    <h1 class="authCardTitle">Set New Password</h1>
    <p class="authCardSubtitle">Enter your new secure password</p>

    <div id="resetAlert" class="authAlert danger hidden">
      <div class="alertIcon">⛔</div>
      <div class="alertContent" id="resetAlertText"></div>
    </div>

    <div id="resetSuccessAlert" class="authAlert success hidden">
      <div class="alertIcon">✓</div>
      <div class="alertContent" id="resetSuccessText"></div>
    </div>

    <form id="resetForm" class="authForm" novalidate>
      <div class="formGroup">
        <label for="resetPassword" class="authFieldLabel">New Password</label>
        <div class="inputWrapper">
          <input type="password" id="resetPassword" class="authFieldInput" placeholder="Min. 8 characters" autocomplete="new-password" required>
          <button type="button" class="pwToggleBtn" id="resetPwToggle" aria-label="Toggle password visibility">👁</button>
        </div>
        <div class="pwRequirements">
          <span class="pwReqItem" id="resetReqLen">Min 8 chars</span>
          <span class="pwReqItem" id="resetReqUpper">Uppercase</span>
          <span class="pwReqItem" id="resetReqLower">Lowercase</span>
          <span class="pwReqItem" id="resetReqNum">Number / Symbol</span>
        </div>
        <div class="formError hidden" id="resetPwErr"></div>
      </div>

      <div class="formGroup">
        <label for="resetConfirmPassword" class="authFieldLabel">Confirm New Password</label>
        <div class="inputWrapper">
          <input type="password" id="resetConfirmPassword" class="authFieldInput" placeholder="Repeat new password" autocomplete="new-password" required>
          <button type="button" class="pwToggleBtn" id="resetConfirmToggle" aria-label="Toggle password visibility">👁</button>
        </div>
        <div class="formError hidden" id="resetConfirmErr"></div>
      </div>

      <button type="submit" class="authSubmitBtn" id="resetSubmitBtn">
        <span class="btnText">Save New Password</span>
        <span class="btnSpinner hidden"><i class="spin"></i> Updating Password…</span>
      </button>
    </form>
  `;

  const belowCard = `<a href="#view=login" id="toLoginFromReset" class="authBelowLink">Return to Sign In</a>`;

  renderAuthFrame(container, cardInner, belowCard);

  setupPasswordToggle("resetPassword", "resetPwToggle");
  setupPasswordToggle("resetConfirmPassword", "resetConfirmToggle");

  const pwInput = $("resetPassword");
  pwInput.oninput = () => {
    const val = pwInput.value;
    updateReqItem("resetReqLen", val.length >= 8);
    updateReqItem("resetReqUpper", /[A-Z]/.test(val));
    updateReqItem("resetReqLower", /[a-z]/.test(val));
    updateReqItem("resetReqNum", /[0-9\W]/.test(val));
  };

  const form = $("resetForm");
  const submitBtn = $("resetSubmitBtn");
  const alertBox = $("resetAlert");
  const alertText = $("resetAlertText");
  const successBox = $("resetSuccessAlert");
  const successText = $("resetSuccessText");

  // Check if there is an active session or recovery tokens in URL
  const currentSession = getCurrentUser();
  const hash = window.location.hash || "";
  const search = window.location.search || "";
  const hasRecoveryTokens = hash.includes("access_token") || search.includes("code=") || search.includes("token_hash=");

  if (!currentSession && !hasRecoveryTokens) {
    alertText.innerHTML = `
      <div><strong>No Active Password Reset Session</strong></div>
      <div style="margin-top:4px;font-size:12px;opacity:.9">
        To set a new password, you must open the password recovery link sent to your email.
      </div>
      <div style="margin-top:10px">
        <button type="button" class="authSubmitBtn" id="noSessionForgotBtn" style="padding:6px 14px;font-size:12px;width:auto">
          Request Password Reset Link
        </button>
      </div>
    `;
    alertBox.classList.remove("hidden");
    const noSessionBtn = $("noSessionForgotBtn");
    if (noSessionBtn) {
      noSessionBtn.onclick = () => {
        if (window.NETRA_NAV) window.NETRA_NAV("forgot-password");
      };
    }
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    clearErrors(["resetPwErr", "resetConfirmErr"], alertBox);
    successBox.classList.add("hidden");

    const password = $("resetPassword").value;
    const confirmPassword = $("resetConfirmPassword").value;

    let hasError = false;
    const pwCheck = validatePassword(password);
    if (!pwCheck.isValid) {
      showFieldError("resetPwErr", "Password requirements not met: " + pwCheck.errors.join(", "));
      hasError = true;
    }
    if (password !== confirmPassword) {
      showFieldError("resetConfirmErr", "Passwords do not match.");
      hasError = true;
    }
    if (hasError) return;

    setLoading(submitBtn, true);
    try {
      await updatePassword(password);
      successText.innerHTML = `
        <strong>Password Successfully Updated!</strong>
        <p>Your password has been changed. You will be redirected to the sign in page in a moment…</p>
      `;
      successBox.classList.remove("hidden");
      form.reset();

      setTimeout(() => {
        if (window.NETRA_NAV) window.NETRA_NAV("login");
      }, 2400);
    } catch (err) {
      const msg = formatAuthError(err);
      alertText.innerHTML = `
        <div>${esc(msg)}</div>
        <div style="margin-top:10px">
          <button type="button" class="authSubmitBtn" id="resetErrorActionBtn" style="padding:6px 14px;font-size:12px;width:auto">
            Request New Reset Link
          </button>
        </div>
      `;
      alertBox.classList.remove("hidden");
      const actionBtn = $("resetErrorActionBtn");
      if (actionBtn) {
        actionBtn.onclick = () => {
          if (window.NETRA_NAV) window.NETRA_NAV("forgot-password");
        };
      }
    } finally {
      setLoading(submitBtn, false);
    }
  };

  $("toLoginFromReset").onclick = (e) => {
    e.preventDefault();
    if (window.NETRA_NAV) window.NETRA_NAV("login");
  };
}

/**
 * Setup password show/hide button toggle
 */
function setupPasswordToggle(inputId, toggleBtnId) {
  const input = $(inputId);
  const btn = $(toggleBtnId);
  if (!input || !btn) return;

  btn.onclick = () => {
    const isPassword = input.type === "password";
    input.type = isPassword ? "text" : "password";
    btn.textContent = isPassword ? "🙈" : "👁";
    btn.setAttribute("aria-label", isPassword ? "Hide password" : "Show password");
  };
}

function updateReqItem(id, satisfied) {
  const node = $(id);
  if (!node) return;
  node.classList.toggle("satisfied", satisfied);
}

function showFieldError(errorId, message) {
  const el = $(errorId);
  if (!el) return;
  el.textContent = message;
  el.classList.remove("hidden");
}

function clearErrors(errorIds, alertBox) {
  for (const id of errorIds) {
    const el = $(id);
    if (el) {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }
  if (alertBox) {
    alertBox.classList.add("hidden");
  }
}

function setLoading(button, isLoading) {
  if (!button) return;
  button.disabled = isLoading;
  const txt = button.querySelector(".btnText");
  const spinner = button.querySelector(".btnSpinner");
  if (txt) txt.classList.toggle("hidden", isLoading);
  if (spinner) spinner.classList.toggle("hidden", !isLoading);
}

/**
 * Shows the in-app Supabase Connection Setup Modal
 */
export function showConfigModal() {
  let modal = $("authConfigModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "authConfigModal";
    modal.className = "modalBackdrop";
    document.body.appendChild(modal);
  }

  const current = getSupabaseConfig();

  modal.innerHTML = `
    <div class="modalDialog">
      <div class="modalHeader">
        <h3 class="modalTitle">Supabase Project Connection</h3>
        <button class="modalCloseBtn" id="closeConfigModal" aria-label="Close dialog">✕</button>
      </div>
      <div class="modalBody">
        <p class="modalDesc">
          Provide your project’s public Supabase URL and Anonymous Client Key from the <b>Supabase Dashboard &gt; Project Settings &gt; API</b>.
        </p>

        <div class="modalAlert info">
          <strong>Security Notice:</strong>
          Never enter your <code>service_role</code> secret key here. Only the public <code>anon</code> key is permitted for client-side authentication.
        </div>

        <div class="formGroup" style="margin-top:12px;">
          <label for="cfgSupabaseUrl" class="formLabel">Supabase Project URL</label>
          <input type="url" id="cfgSupabaseUrl" class="formInput" placeholder="https://xyzcompany.supabase.co" value="${esc(current.url)}">
        </div>

        <div class="formGroup">
          <label for="cfgSupabaseKey" class="formLabel">Supabase Anon Key (Public Client Key)</label>
          <input type="text" id="cfgSupabaseKey" class="formInput" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." value="${esc(current.anonKey)}">
        </div>
      </div>
      <div class="modalFooter">
        <button class="tbtn" id="cancelConfigModal" type="button">Cancel</button>
        <button class="tbtn primary" id="saveConfigModal" type="button">Save Connection</button>
      </div>
    </div>
  `;

  modal.classList.add("open");

  const close = () => modal.classList.remove("open");
  $("closeConfigModal").onclick = close;
  $("cancelConfigModal").onclick = close;

  $("saveConfigModal").onclick = () => {
    const url = $("cfgSupabaseUrl").value.trim();
    const anonKey = $("cfgSupabaseKey").value.trim();

    if (!url || !anonKey) {
      alert("Please provide both the Supabase URL and Anon Key.");
      return;
    }

    setSupabaseCredentials({ url, anonKey });
    close();

    // Re-render current view if on login or signup
    if (window.NETRA_VIEW_ID === "login") {
      renderLoginView($("viewLogin"));
    } else if (window.NETRA_VIEW_ID === "signup") {
      renderSignupView($("viewSignup"));
    }

    if (window.NETRA_TOAST) {
      window.NETRA_TOAST("Supabase connection configured successfully");
    }
  };
}

/**
 * Updates the Header user status elements
 */
export function updateUserControls(container, { onLoginClick, onLogoutClick } = {}) {
  const user = getCurrentUser();
  const profile = getCurrentProfile();
  const authed = isAuthenticated();

  if (!container) return;

  if (authed && user) {
    const name = (profile && profile.full_name) || (user.user_metadata && user.user_metadata.full_name) || user.email.split("@")[0];
    const role = (profile && profile.role) || "investigator";
    const initials = name.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase();

    container.innerHTML = `
      <div class="userChip" title="Logged in as ${esc(user.email)}">
        <span class="userAvatar">${esc(initials)}</span>
        <div class="userInfo">
          <span class="userName">${esc(name)}</span>
          <span class="userRole pill ${role === "admin" ? "sev5" : role === "investigator" ? "sev2" : "code"}">${esc(role.toUpperCase())}</span>
        </div>
        <button class="tbtn sm" data-action="view-profile" title="View your profile">👤 Profile</button>
        <button class="tbtn sm warn" data-action="sign-out" title="Sign out of NETRA">Sign Out</button>
      </div>
    `;

    container.querySelector("[data-action='sign-out']").onclick = async () => {
      await signOut();
      if (onLogoutClick) onLogoutClick();
    };

    container.querySelector("[data-action='view-profile']").onclick = () => {
      showProfileModal(user, profile);
    };
  } else {
    container.innerHTML = `
      <button class="tbtn primary sm" data-action="sign-in" title="Sign in to your account">
        <span class="ic">🔒</span> Sign In
      </button>
    `;

    container.querySelector("[data-action='sign-in']").onclick = () => {
      if (onLoginClick) onLoginClick();
    };
  }
}

/**
 * Shows a modal with the current user's profile information
 */
function showProfileModal(user, profile) {
  let modal = document.getElementById("userProfileModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "userProfileModal";
    modal.className = "modalBackdrop";
    document.body.appendChild(modal);
  }

  const name = (profile && profile.full_name) || (user.user_metadata && user.user_metadata.full_name) || user.email.split("@")[0];
  const role = (profile && profile.role) || "investigator";
  const email = user.email || "";
  const initials = name.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase();
  const createdAt = user.created_at ? new Date(user.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
  const lastSignIn = user.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

  modal.innerHTML = `
    <div class="modalDialog" style="max-width:420px">
      <div class="modalHeader">
        <h3 class="modalTitle">Investigator Profile</h3>
        <button class="modalCloseBtn" id="closeProfileModal" aria-label="Close">✕</button>
      </div>
      <div class="modalBody" style="padding:20px 24px">
        <div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">
          <div style="width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;color:#fff;flex-shrink:0">${esc(initials)}</div>
          <div>
            <div style="font-size:16px;font-weight:600;color:var(--strong2)">${esc(name)}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:3px">${esc(email)}</div>
            <span class="pill sev2" style="margin-top:5px;display:inline-block">${esc(role.toUpperCase())}</span>
          </div>
        </div>
        <div style="display:grid;gap:10px">
          <div style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:12px 14px">
            <div style="font-size:9.5px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase;margin-bottom:4px">User ID</div>
            <div style="font-size:11px;font-family:var(--mono);color:var(--mono-fg);word-break:break-all">${esc(user.id || "—")}</div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:12px 14px">
              <div style="font-size:9.5px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase;margin-bottom:4px">Account Created</div>
              <div style="font-size:12px;color:var(--text)">${esc(createdAt)}</div>
            </div>
            <div style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:12px 14px">
              <div style="font-size:9.5px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase;margin-bottom:4px">Last Sign In</div>
              <div style="font-size:12px;color:var(--text)">${esc(lastSignIn)}</div>
            </div>
          </div>
        </div>
      </div>
      <div class="modalFooter">
        <button class="tbtn" id="closeProfileModalBtn">Close</button>
      </div>
    </div>
  `;

  modal.classList.add("open");

  const close = () => modal.classList.remove("open");
  document.getElementById("closeProfileModal").onclick = close;
  document.getElementById("closeProfileModalBtn").onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };
}
