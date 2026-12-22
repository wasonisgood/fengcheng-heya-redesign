/* 後台帳號登入（Firebase Authentication）：Email 密碼、Google、手機簡訊驗證碼。
 *
 * 登入只負責證明「你是誰」；能不能進後台由後端的人員名單決定（functions/src/auth.js）。
 * 這個模組把最新的 ID Token 以 'fch-auth' 事件交給 js/admin.js，並提供 FCHAdminAuth.signOut()。
 * 示範模式（apiMode = "mock"）不需要登入，直接發出 mode: "mock"。 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth, onIdTokenChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, GoogleAuthProvider, signInWithPopup, signInWithPhoneNumber,
  linkWithPhoneNumber, verifyBeforeUpdateEmail, RecaptchaVerifier, signOut,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';

const cfg = window.APP_CONFIG || {};
const $ = (s) => document.querySelector(s);
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
const ERRORS = {
  'auth/invalid-credential': '帳號或密碼不正確',
  'auth/invalid-email': 'Email 格式不正確',
  'auth/weak-password': '密碼至少 8 碼',
  'auth/email-already-in-use': '這個 Email 已建立過帳號，請直接登入',
  'auth/too-many-requests': '嘗試次數過多，請稍後再試',
  'auth/operation-not-allowed': '此登入方式尚未開啟，請聯絡管理員',
  'auth/unauthorized-domain': '此網域尚未被授權登入，請聯絡管理員',
  'auth/invalid-phone-number': '手機格式不正確',
  'auth/invalid-verification-code': '驗證碼不正確',
  'auth/code-expired': '驗證碼已過期，請重新取得',
  'auth/popup-closed-by-user': '已取消 Google 登入',
  'auth/quota-exceeded': '簡訊額度已用完，請稍後再試',
  'auth/captcha-check-failed': '人機驗證失敗，請再試一次',
  'auth/requires-recent-login': '為了安全，請先登出後重新登入，再綁定',
  'auth/credential-already-in-use': '這個手機已綁定其他帳號',
};
const explain = (e) => ERRORS[e && e.code] || (e && e.message) || '登入失敗，請稍後再試';

let auth = null;
let verifier = null;
let phoneConfirm = null;

function say(text, isErr) {
  const el = $('#auth-msg');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-err', Boolean(isErr));
}

function emit(detail) {
  document.dispatchEvent(new CustomEvent('fch-auth', { detail }));
}

/* ---------- 登入動作 ---------- */
async function passwordSubmit(form, signup) {
  const email = form.email.value.trim().toLowerCase();
  const password = form.password.value;
  if (!EMAIL_RE.test(email)) return say('請輸入正確的 Email', true);
  if (password.length < 8) return say('密碼至少 8 碼', true);
  if (signup) {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await sendEmailVerification(cred.user);
    await signOut(auth);
    form.password.value = '';
    return say('已寄出驗證信。請點信中的連結完成驗證，再回來登入。（管理員也需要先把這個 Email 加入人員名單）');
  }
  const cred = await signInWithEmailAndPassword(auth, email, password);
  if (!cred.user.emailVerified) {
    await sendEmailVerification(cred.user);
    await signOut(auth);
    return say('請先到信箱完成 Email 驗證，我們已重新寄出驗證信。', true);
  }
  return say('');
}

async function phoneStart(form) {
  const digits = form.phone.value.replace(/[\s-]/g, '');
  if (!/^09\d{8}$/.test(digits)) return say('請輸入 09 開頭的 10 碼手機號碼', true);
  if (!verifier) {
    verifier = new RecaptchaVerifier(auth, 'recaptcha', { size: 'invisible' });
  }
  try {
    phoneConfirm = await signInWithPhoneNumber(auth, `+886${digits.slice(1)}`, verifier);
  } catch (err) {
    // 人機驗證需要重新建立，否則下一次會沿用失效的元件
    if (verifier) verifier.clear();
    verifier = null;
    throw err;
  }
  $('#phone-code-form').hidden = false;
  return say('驗證碼已傳送到你的手機，請在 5 分鐘內輸入。');
}

async function phoneConfirmSubmit(form) {
  const code = form.code.value.trim();
  if (!/^\d{6}$/.test(code)) return say('驗證碼為 6 位數字', true);
  if (!phoneConfirm) return say('請先取得驗證碼', true);
  await phoneConfirm.confirm(code);
  phoneConfirm = null;
  form.reset();
  $('#phone-code-form').hidden = true;
  return say('');
}

/* ---------- 啟動 ---------- */
/** 後台人員需要同時有「已驗證的 Email」與「手機」；回傳還缺哪一項 */
function missingFactors(user) {
  const missing = [];
  if (!(user.email && user.emailVerified)) missing.push('email');
  if (!user.phoneNumber) missing.push('phone');
  return missing;
}

/** 顯示綁定表單：只顯示缺少的那一項，並隱藏登入表單 */
function showBind(missing) {
  const show = missing.length > 0;
  $('#bind').hidden = !show;
  $('#login-methods').hidden = show;
  $('#bind-phone-form').hidden = !missing.includes('phone');
  $('#bind-phone-code').hidden = true;
  $('#bind-email-form').hidden = !missing.includes('email');
  $('#bind-refresh').hidden = !show;
  $('#recaptcha').hidden = !show;
}

async function bindPhoneStart(form) {
  const digits = form.phone.value.replace(/[\s-]/g, '');
  if (!/^09\d{8}$/.test(digits)) return say('請輸入 09 開頭的 10 碼手機號碼', true);
  if (!verifier) verifier = new RecaptchaVerifier(auth, 'recaptcha', { size: 'invisible' });
  try {
    phoneConfirm = await linkWithPhoneNumber(auth.currentUser, `+886${digits.slice(1)}`, verifier);
  } catch (err) {
    if (verifier) verifier.clear();
    verifier = null;
    throw err;
  }
  $('#bind-phone-code').hidden = false;
  return say('驗證碼已傳送到你的手機，請在 5 分鐘內輸入。');
}

async function bindPhoneCode(form) {
  const code = form.code.value.trim();
  if (!/^\d{6}$/.test(code)) return say('驗證碼為 6 位數字', true);
  if (!phoneConfirm) return say('請先取得驗證碼', true);
  await phoneConfirm.confirm(code);
  phoneConfirm = null;
  // 手機已綁定，強制刷新 Token，讓後台拿到新的 phone_number
  await auth.currentUser.getIdToken(true);
  return say('手機已綁定。');
}

async function bindEmail(form) {
  const email = form.email.value.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return say('請輸入正確的 Email', true);
  // 寄驗證信到新 Email，點了連結後 Email 才會綁定並標記為已驗證
  await verifyBeforeUpdateEmail(auth.currentUser, email);
  return say('已寄出驗證信。請到信箱點連結，完成後按「我已完成驗證，重新檢查」。');
}

async function refreshBind() {
  if (!auth || !auth.currentUser) return;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  const missing = missingFactors(auth.currentUser);
  if (missing.length) return say(`還缺少：${missing.map((m) => (m === 'email' ? 'Email 驗證' : '手機')).join('、')}`, true);
  return say('');
}

function start() {
  if (cfg.apiMode !== 'remote' || !cfg.firebase) {
    emit({ mode: 'mock' });
    return;
  }
  const app = initializeApp(cfg.firebase);
  auth = getAuth(app);
  // ID Token 約每小時更新一次，這裡會在每次更新時通知後台，避免過期
  onIdTokenChanged(auth, async (user) => {
    if (!user) {
      showBind([]);
      return emit({ signedIn: false });
    }
    const token = await user.getIdToken();
    const missing = missingFactors(user);
    showBind(missing);
    return emit({
      signedIn: true, token, email: user.email || '', phone: user.phoneNumber || '', missing,
    });
  });
}

window.FCHAdminAuth = {
  signOut: async () => { if (auth) await signOut(auth); },
  get user() { return auth ? auth.currentUser : null; },
};

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const kind = form.dataset.auth;
  if (!kind) return;
  e.preventDefault();
  if (!auth) return say('目前是示範模式，不需要登入', true);
  try {
    if (kind === 'password') await passwordSubmit(form, e.submitter && e.submitter.value === 'signup');
    if (kind === 'phone-start') await phoneStart(form);
    if (kind === 'phone-code') await phoneConfirmSubmit(form);
    if (kind === 'bind-phone-start') await bindPhoneStart(form);
    if (kind === 'bind-phone-code') await bindPhoneCode(form);
    if (kind === 'bind-email') await bindEmail(form);
  } catch (err) {
    say(explain(err), true);
  }
});

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-auth-action]');
  if (!btn) return;
  const action = btn.dataset.authAction;
  if (!auth) return say('目前是示範模式，不需要登入', true);
  try {
    if (action === 'google') await signInWithPopup(auth, new GoogleAuthProvider());
    if (action === 'refresh') await refreshBind();
    if (action === 'signout') await signOut(auth);
  } catch (err) {
    say(explain(err), true);
  }
});

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
