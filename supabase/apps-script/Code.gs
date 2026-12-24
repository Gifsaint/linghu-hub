/**
 * 令狐复利社 · member login email sender (Google Apps Script web app).
 *
 * Runs as the owner (Execute as: Me) and sends ONLY the fixed member-login email through the
 * owner's Gmail with MailApp. It is not an open relay:
 *   - the caller must send the long shared secret in the POST body (stored in Script Properties as SHARED_SECRET);
 *   - the caller can only give: one recipient address, a 6-10 digit code, and a login link on the member site;
 *   - subject and body are fixed here; the caller cannot supply text, subject, sender name or attachments.
 *
 * Request  (POST, Content-Type: application/json):
 *   {"secret":"...","to":"buyer@example.com","code":"123456","link":"https://gifsaint.github.io/linghu-hub/members/#login_token=..."}
 * Response (JSON): {"ok":true} or {"ok":false,"error":"..."}
 *
 * Scope used: https://www.googleapis.com/auth/script.send_mail (send only; cannot read the mailbox).
 */

var LINK_PREFIX = 'https://gifsaint.github.io/linghu-hub/members/';
var SENDER_NAME = '令狐复利社';
var EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Constant-time-ish comparison of two strings. */
function safeEqual_(a, b) {
  a = String(a || ''); b = String(b || '');
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return diff === 0;
}

function escapeHtml_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function doGet() {
  return jsonOut_({ ok: false, error: 'post_only' });
}

function doPost(e) {
  var secret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET') || '';
  if (secret.length < 32) return jsonOut_({ ok: false, error: 'not_configured' });

  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return jsonOut_({ ok: false, error: 'bad_json' }); }
  if (!body || typeof body !== 'object') return jsonOut_({ ok: false, error: 'bad_json' });
  if (!safeEqual_(body.secret, secret)) return jsonOut_({ ok: false, error: 'unauthorized' });

  // Only these fields are accepted; anything else (subject, html, cc, bcc, attachments...) is refused.
  var allowed = { secret: 1, to: 1, code: 1, link: 1 };
  for (var k in body) if (Object.prototype.hasOwnProperty.call(body, k) && !allowed[k]) return jsonOut_({ ok: false, error: 'unexpected_field' });

  var to = typeof body.to === 'string' ? body.to.trim() : '';
  var code = typeof body.code === 'string' ? body.code : '';
  var link = typeof body.link === 'string' ? body.link : '';
  if (!to || to.length > 254 || !EMAIL_RE.test(to)) return jsonOut_({ ok: false, error: 'bad_recipient' });
  if (!/^\d{6,10}$/.test(code)) return jsonOut_({ ok: false, error: 'bad_code' });
  if (link.indexOf(LINK_PREFIX + '#login_token=') !== 0 || link.length > 600 || /[\s"'<>]/.test(link)) return jsonOut_({ ok: false, error: 'bad_link' });

  if (MailApp.getRemainingDailyQuota() < 1) return jsonOut_({ ok: false, error: 'quota_exhausted' });

  var subject = '令狐复利社会员登录验证码：' + code;
  var text = '令狐复利社 · 会员登录\n\n验证码：' + code + '（有效期内使用，只能使用一次）\n\n或打开登录链接：' + link + '\n\n如果这不是你本人的操作，忽略这封邮件即可。';
  var html = '<div style="font-family:-apple-system,PingFang SC,Microsoft YaHei,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1a1a1a">'
    + '<h2 style="margin:0 0 12px">令狐复利社 · 会员登录</h2>'
    + '<p>你的登录验证码（有效期内使用，只能使用一次）：</p>'
    + '<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:12px 0">' + escapeHtml_(code) + '</p>'
    + '<p>或者直接点击下面的按钮登录：</p>'
    + '<p><a href="' + escapeHtml_(link) + '" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#d4a52a;color:#1a1204;font-weight:700;text-decoration:none">登录会员资料库</a></p>'
    + '<p style="color:#666;font-size:13px">如果按钮无法打开，请回到会员中心输入上面的验证码。<br>如果这不是你本人的操作，忽略这封邮件即可。</p>'
    + '<p style="color:#666;font-size:13px">我是令狐，我们会员资料库见。</p></div>';

  MailApp.sendEmail({ to: to, subject: subject, body: text, htmlBody: html, name: SENDER_NAME });
  return jsonOut_({ ok: true });
}
