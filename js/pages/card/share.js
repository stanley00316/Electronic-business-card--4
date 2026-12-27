// 公開名片的「分享名片」按鈕：打開行動優先的「交換名片」面板。
// 面板內容：藍金名片預覽、當面掃描用的 QR Code（可切換成名片主人的 LINE 好友碼）、
// 「LINE 傳送名片」、下載 QR Code，以及使用者手動選用的「用其他 App 分享連結」（手機原生分享）與複製備援。
// QR Code 由瀏覽器本機的 qrcodejs 產生，內容絕不送到外部 QR 網站；所有文字都用 textContent，不插入 HTML。
// 需要先載入 share-public.js（公開資料守門員）與 share-line.js（LINE 傳送）。
const cardShareFlow = (() => {
  // share-public.js 沒載入：回 null 交給頁面原本的備援，不讓頁面出錯。
  let pub = null;
  try { pub = typeof cardSharePublic === 'object' ? cardSharePublic : null; } catch { pub = null; }
  if (!pub) return null;
  // 只有 share-line.js 沒載入：停用「LINE 傳送名片」並說明，QR 與手機分享照常可用。
  let lineApi = null;
  try { lineApi = typeof cardShareLine === 'object' ? cardShareLine : null; } catch { lineApi = null; }
  const line = lineApi || { enabled: false, missing: true, send: async () => 'load_failed' };
  const byId = id => document.getElementById(id);
  const trigger = byId('openCardShare');
  const dialog = byId('cardExchange');
  const el = {
    heading: byId('exchangeHeading'), close: byId('exchangeClose'),
    platform: byId('exchangePlatform'), name: byId('exchangeName'), title: byId('exchangeTitle'), company: byId('exchangeCompany'),
    showCard: byId('exchangeShowCard'), showLine: byId('exchangeShowLine'),
    qr: byId('exchangeQr'), caption: byId('exchangeQrCaption'), qrRetry: byId('exchangeQrRetry'),
    line: byId('exchangeLine'), download: byId('exchangeDownload'), native: byId('exchangeNative'),
    status: byId('exchangeStatus'), fallback: byId('cardShareFallback'), copy: byId('copyCardLink'), linkText: byId('cardLinkText')
  };
  const t = pub.translate;

  // data：開面板當下固定的公開資料（預覽、QR 與 LINE 訊息都用同一份）。
  // generation：每次開／關面板都加一，晚到的 QR 或 LINE 結果就不會蓋到新畫面。
  let data = null;
  let lineUrl = '';
  let mode = 'card';
  let generation = 0;
  let qrTurn = 0;
  let qrReady = false;
  let restoreFocus = null;
  let sharing = false;
  let copying = false;
  let lineBusy = false;

  function say(zh, en) {
    el.status.textContent = zh ? t(zh, en) : '';
  }

  // 面板仍開著、還是同一張公開名片（網址與公開狀態都沒變）才算有效。
  function stillValid(turn) {
    return dialog.open && turn === generation && !!data && pub.cleanUrl() === data.url;
  }

  // 名片已不能交換（被隱藏、停用或換了名片）：關面板並停用按鈕，避免分享到過時的內容。
  function invalidate() {
    trigger.disabled = !pub.cardId();
    if (dialog.open) dialog.close();
  }

  function hideFallback() {
    el.fallback.hidden = true;
    el.linkText.hidden = true;
    el.linkText.value = '';
  }

  // 只顯示「複製名片連結」按鈕讓使用者自己決定，不自動複製，也不跳出額外視窗。
  function offerCopy(zh, en) {
    say(zh, en);
    el.linkText.hidden = true;
    el.linkText.value = '';
    el.fallback.hidden = false;
  }

  function paintLabels() {
    el.heading.textContent = t('交換名片', 'Exchange cards');
    el.close.setAttribute('aria-label', t('關閉', 'Close'));
    el.showCard.textContent = t('名片 QR', 'Card QR');
    el.showLine.textContent = t('LINE 好友碼', 'LINE friend QR');
    el.qrRetry.textContent = t('重新產生 QR Code', 'Try QR Code again');
    el.line.textContent = t('LINE 傳送名片', 'Send card via LINE');
    el.download.textContent = t('下載 QR Code', 'Download QR Code');
    el.native.textContent = t('用其他 App 分享連結', 'Share link with another app');
  }

  // 藍金預覽：沒有職稱或公司就整行省略；右上角只放平台小字。
  function paintArt() {
    el.platform.textContent = data.platform;
    el.name.textContent = data.name;
    for (const [node, value] of [[el.title, data.title], [el.company, data.company]]) {
      node.textContent = value;
      node.hidden = !value;
    }
  }

  function paintMode() {
    el.showCard.setAttribute('aria-pressed', String(mode === 'card'));
    el.showLine.setAttribute('aria-pressed', String(mode === 'line'));
    el.showLine.hidden = !lineUrl;
    el.caption.textContent = mode === 'line'
      ? t('用 LINE 掃描後，確認加入名片主人為好友', 'Scan with LINE, then confirm adding the card owner as a friend')
      : t('掃描後開啟這張電子名片', 'Scan to open this digital card');
    el.qr.setAttribute('aria-label', mode === 'line' ? t('LINE 好友 QR Code', 'LINE friend QR Code') : t('電子名片 QR Code', 'Digital card QR Code'));
  }

  // 在本機產生 QR Code。每次重畫都清空舊圖並核對編號，避免舊的或別張名片的 QR 殘留。
  async function renderQr() {
    const turn = ++qrTurn;
    const openTurn = generation;
    qrReady = false;
    el.download.disabled = true;
    el.qrRetry.hidden = true;
    el.qr.replaceChildren();
    if (!stillValid(openTurn)) return invalidate();
    const text = mode === 'line' ? lineUrl : data.url;
    if (!text) return;
    try {
      if (typeof loadQRCodeScript === 'function') await loadQRCodeScript();
      if (turn !== qrTurn || !stillValid(openTurn)) return;
      if (typeof QRCode === 'undefined') throw new Error('QR_MISSING');
      el.qr.replaceChildren();
      new QRCode(el.qr, { text, width: 200, height: 200, colorDark: '#0b1f44', colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M });
      qrReady = true;
      el.download.disabled = false;
    } catch {
      if (turn !== qrTurn || !dialog.open) return;
      el.qr.replaceChildren();
      el.qrRetry.hidden = false;
      say('QR Code 載入失敗，請確認網路後按「重新產生 QR Code」。其他分享方式仍可使用。',
        'QR Code could not load. Check your connection and tap “Try QR Code again”. Other options still work.');
    }
  }

  function switchMode(next) {
    if (next === 'line' && !lineUrl) return;
    if (mode === next && qrReady) return;
    mode = next;
    say('');
    paintMode();
    renderQr();
  }

  function open(notice) {
    if (dialog.open) return;
    const snap = pub.snapshot();
    if (!snap) {
      trigger.disabled = true;
      return;
    }
    data = snap;
    lineUrl = pub.personalLine();
    mode = 'card';
    generation++;
    restoreFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : trigger;
    hideFallback();
    paintLabels();
    paintArt();
    paintMode();
    el.line.disabled = !line.enabled || lineBusy;
    say('');
    if (line.missing) say('LINE 傳送元件沒有載入，請確認網路後重新整理；QR Code 與其他分享方式仍可使用。',
      'LINE sending did not load. Check your connection and reload; the QR Code and other options still work.');
    else if (!line.enabled) say('LINE 傳送尚未設定，可先使用 QR Code 或其他分享方式。', 'LINE sending is not set up yet. Use the QR Code or other options.');
    else if (notice === 'choose') say('已登入 LINE。請再按一次「LINE 傳送名片」選擇好友。', 'Signed in to LINE. Tap “Send card via LINE” again to choose friends.');
    else if (notice === 'retry') say('LINE 登入沒有完成。可再按「LINE 傳送名片」重試，或改用其他方式。', 'LINE login was not completed. Tap “Send card via LINE” to retry, or use another option.');
    dialog.showModal();
    renderQr();
  }

  // 名片剛載入時會淡入，第一幀完全透明。等淡入完成才讀取可見的姓名、職稱與公司。
  function openWhenSettled(notice) {
    const fade = byId('previewCard')?.getAnimations?.().find(animation => animation.animationName === 'slideCard');
    if (!fade) return open(notice);
    const done = () => open(notice);
    fade.finished.then(done, done);
  }

  function canShareUrl(url) {
    if (typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare !== 'function') return true;
    try { return navigator.canShare({ url }) !== false; } catch { return false; }
  }

  // 使用者自己選的「用其他 App 分享連結」：按下的同一瞬間呼叫手機分享，只帶單一乾淨網址。
  // 取消安靜結束；不支援或失敗時才提供「複製名片連結」，絕不自動複製或改貼。
  function shareNative() {
    if (sharing) return;
    const turn = generation;
    if (!stillValid(turn)) return invalidate();
    const url = data.url;
    hideFallback();
    say('');
    if (!canShareUrl(url)) {
      offerCopy('這個瀏覽器無法直接分享，可改用下方按鈕複製名片連結。', 'This browser cannot share directly. You can copy the card link below.');
      return;
    }
    sharing = true;
    el.native.disabled = true;
    el.native.setAttribute('aria-busy', 'true');
    let pending;
    try {
      pending = navigator.share({ url });
    } catch (error) {
      pending = Promise.reject(error);
    }
    Promise.resolve(pending).then(() => {}, error => {
      if (error?.name === 'AbortError' || turn !== generation) return;
      offerCopy('分享沒有完成，可再按一次，或改用下方按鈕複製名片連結。', 'Sharing did not finish. Try again, or copy the card link below.');
    }).finally(() => {
      sharing = false;
      el.native.disabled = false;
      el.native.removeAttribute('aria-busy');
    });
  }

  // 先用新版剪貼簿，不行再用舊方法；兩種都失敗時回傳 false。
  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 改用下方舊方法。 */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.body.appendChild(area);
      area.select();
      const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      area.remove();
      return Boolean(copied);
    } catch {
      return false;
    }
  }

  // 使用者按「複製名片連結」才複製；複製前再確認名片仍公開。真的複製不了就顯示連結讓人手動複製。
  async function copy() {
    if (copying) return;
    if (!stillValid(generation)) {
      hideFallback();
      invalidate();
      return;
    }
    const url = data.url;
    copying = true;
    el.copy.disabled = true;
    try {
      if (await writeClipboard(url)) {
        el.linkText.hidden = true;
        el.linkText.value = '';
        say('已複製名片連結。', 'Card link copied.');
        return;
      }
      el.linkText.value = url;
      el.linkText.hidden = false;
      say('無法自動複製，請長按下方連結手動複製。', 'Could not copy automatically. Press and hold the link below to copy it.');
      el.linkText.focus();
      el.linkText.select();
    } finally {
      copying = false;
      el.copy.disabled = false;
    }
  }

  // 下載目前顯示的 QR Code 圖檔（名片或 LINE 好友碼）。
  function download() {
    if (!qrReady || !stillValid(generation)) return;
    const canvas = el.qr.querySelector('canvas');
    const img = el.qr.querySelector('img');
    const href = canvas ? canvas.toDataURL('image/png') : img?.src;
    if (!href || !/^data:image\/png/.test(href)) return;
    const link = document.createElement('a');
    link.href = href;
    link.download = mode === 'line' ? 'LINE-friend-QRCode.png' : 'digital-card-QRCode.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  // 要離開本頁去 LINE 登入前：「留下資料」還有沒送出的內容就先問，避免草稿丟失。
  function beforeLeave() {
    if (!pub.hasUnsentLead()) return true;
    return window.confirm(t('「留下資料」還有沒送出的內容，前往 LINE 登入會離開本頁，內容可能不會保留。確定要前往嗎？',
      'You have unsent text in “Contact Me”. LINE login leaves this page and it may be lost. Continue?'));
  }

  const lineMessages = {
    sent: ['名片已用 LINE 傳送。', 'Card sent via LINE.'],
    cancelled: ['沒有送出（已取消）。可再按一次選擇好友。', 'Nothing was sent (cancelled). Tap again to choose friends.'],
    login_redirect: ['正在前往 LINE 登入，回來後請再按一次「LINE 傳送名片」。', 'Opening LINE login. When you return, tap “Send card via LINE” again.'],
    login_cancelled: ['已取消前往 LINE 登入，沒有送出。', 'LINE login was cancelled. Nothing was sent.'],
    login_required: ['LINE 尚未登入，請重新開啟 LINE 後再試，或改用其他方式。', 'LINE is not signed in. Reopen LINE and try again, or use another option.'],
    unsupported: ['這個 LINE 版本無法選擇好友，請更新 LINE 後再試，或改用其他方式。', 'This LINE version cannot choose friends. Update LINE and retry, or use another option.'],
    load_failed: ['無法下載 LINE 傳送元件，請確認網路後再按一次重試。', 'Could not load LINE sending. Check your connection and tap again.'],
    failed: ['LINE 傳送沒有完成，請再按一次重試，或改用其他方式。', 'LINE sending did not finish. Tap again to retry, or use another option.'],
    disabled: ['LINE 傳送尚未設定，可先使用 QR Code 或其他分享方式。', 'LINE sending is not set up yet. Use the QR Code or other options.']
  };

  // 「LINE 傳送名片」：只在使用者按下時才啟動；處理中再按不會重複送。
  async function shareLine() {
    if (lineBusy) return;
    const turn = generation;
    if (!stillValid(turn)) return invalidate();
    lineBusy = true;
    el.line.disabled = true;
    el.line.setAttribute('aria-busy', 'true');
    hideFallback();
    say('正在開啟 LINE…', 'Opening LINE…');
    let code;
    try {
      code = await line.send(data, () => stillValid(turn), beforeLeave);
    } catch {
      code = 'failed';
    } finally {
      lineBusy = false;
      el.line.removeAttribute('aria-busy');
      el.line.disabled = !line.enabled;
    }
    if (turn !== generation || !dialog.open) return;
    if (code === 'stale') return invalidate();
    const text = lineMessages[code] || lineMessages.failed;
    say(text[0], text[1]);
  }

  // 關閉（× 按鈕或鍵盤 Esc）：作廢進行中的 QR／LINE 回報，把焦點還給原本的按鈕。
  dialog.addEventListener('close', () => {
    generation++;
    qrTurn++;
    el.qr.replaceChildren();
    qrReady = false;
    hideFallback();
    const target = restoreFocus && restoreFocus.isConnected !== false ? restoreFocus : trigger;
    restoreFocus = null;
    if (target && typeof target.focus === 'function') target.focus();
  });
  // 點面板外的暗色背景也可關閉。
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });

  trigger.onclick = () => openWhenSettled();
  el.close.onclick = () => dialog.close();
  el.showCard.onclick = () => switchMode('card');
  el.showLine.onclick = () => switchMode('line');
  el.qrRetry.onclick = () => { say(''); renderQr(); };
  el.native.onclick = shareNative;
  el.copy.onclick = copy;
  el.download.onclick = download;
  el.line.onclick = shareLine;

  // 名片資料載入完成後才開放按鈕；不公開、停用、草稿或網址不符時維持停用。
  // notice 是 LINE 登入返回的提示：只重新打開面板並說明，不會自動選人或送出。
  return {
    ready(notice) {
      trigger.disabled = !pub.cardId();
      if (notice && !trigger.disabled) openWhenSettled(notice);
    }
  };
})();
