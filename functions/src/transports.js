'use strict';
/**
 * 真實的傳輸層（僅在 Functions 執行環境使用）。
 * 任一必要設定缺少時回傳 null，對應的通知會標記為「略過」，不會報錯。
 */

/** 設定值是否有效（Secret 若仍是佔位字串 "disabled" 視為未設定） */
const configured = (v) => typeof v === 'string' && v.trim() !== '' && v.trim() !== 'disabled';

function createMailTransport({ host, port, user, pass, from }) {
  if (!configured(host) || !configured(user) || !configured(pass) || !configured(from)) return null;
  // 延遲載入，避免測試環境必須安裝
  // eslint-disable-next-line global-require
  const nodemailer = require('nodemailer');
  const p = Number(port) || 587;
  const transporter = nodemailer.createTransport({
    host,
    port: p,
    secure: p === 465,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    send: (msg) => transporter.sendMail({ from, ...msg }),
  };
}

function createPushTransport({ publicKey, privateKey, subject }) {
  if (!configured(publicKey) || !configured(privateKey)) return null;
  // eslint-disable-next-line global-require
  const webpush = require('web-push');
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return {
    send: (subscription, payload) => webpush.sendNotification(subscription, payload, { TTL: 86_400 }),
  };
}

module.exports = { createMailTransport, createPushTransport, configured };
