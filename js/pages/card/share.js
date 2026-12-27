// 公開名片的「分享名片」按鈕：按下當下直接叫出手機內建的分享面板，只分享一個乾淨的名片網址。
// 不開預覽視窗、不下載 LINE 元件、不要求登入，也不另外開網頁。
const cardShareFlow = (() => {
  // 固定分享原專案的公開名片網址，避免把測試站或其他網域的網址分享出去。
  const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const byId = id => document.getElementById(id);
  const trigger = byId('openCardShare');
  const status = byId('shareStatus');
  const fallback = byId('cardShareFallback');
  const copyButton = byId('copyCardLink');
  const linkText = byId('cardLinkText');
  const translate = (zh, en) => document.body.classList.contains('lang-en') ? en : zh;
  // 防連點：分享面板開著或正在複製時，再按也不會重複叫出。
  let sharing = false;
  let copying = false;

  // 只從已載入、公開中的這張名片取得網址；任何一項不符合就不分享。
  // 網址只留 id，不帶問候語、標題、#、openExternalBrowser 或其他參數。
  function current() {
    const context = typeof __uvacoPublicCardContext === 'undefined' ? null : __uvacoPublicCardContext;
    const card = context?.card;
    const id = context?.userId;
    const params = new URLSearchParams(location.search);
    const ids = params.getAll('id');
    if (!card || card.is_visible !== true || card.admin_disabled || typeof id !== 'string' || !uuid.test(id) ||
        card.user_id !== id.toLowerCase() || ids.length !== 1 || ids[0] !== id ||
        ['contact', 'draft', 'preview'].some(key => params.has(key)) ||
        [card, context.pj].some(item => item?.is_draft || item?.isDraft || item?.draft === true || item?.status === 'draft')) return '';
    return endpoint + '?id=' + id.toLowerCase();
  }

  function say(zh, en) {
    status.textContent = zh ? translate(zh, en) : '';
  }

  function hideFallback() {
    fallback.hidden = true;
    linkText.hidden = true;
    linkText.value = '';
  }

  // 只顯示「複製名片連結」按鈕讓使用者自己決定，不自動複製，也不跳出額外視窗。
  function offerCopy(zh, en) {
    say(zh, en);
    linkText.hidden = true;
    linkText.value = '';
    fallback.hidden = false;
  }

  function canShareUrl(url) {
    if (typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare !== 'function') return true;
    try { return navigator.canShare({ url }) !== false; } catch { return false; }
  }

  function finishShare() {
    sharing = false;
    trigger.removeAttribute('aria-busy');
    trigger.disabled = !current();
  }

  // 一定要在按下的同一瞬間呼叫系統分享，中間不能先等待別的事情，否則手機會拒絕開啟。
  function share() {
    if (sharing) return;
    const url = current();
    hideFallback();
    say('');
    if (!url) {
      trigger.disabled = true;
      return;
    }
    if (!canShareUrl(url)) {
      offerCopy('這個瀏覽器無法直接分享，可改用下方按鈕複製名片連結。',
        'This browser cannot share directly. You can copy the card link below.');
      return;
    }
    sharing = true;
    trigger.disabled = true;
    trigger.setAttribute('aria-busy', 'true');
    let pending;
    try {
      pending = navigator.share({ url });
    } catch (error) {
      pending = Promise.reject(error);
    }
    Promise.resolve(pending).then(() => {}, error => {
      // 使用者自己關掉分享面板：不顯示任何訊息，可直接再按一次。
      if (error?.name === 'AbortError') return;
      offerCopy('分享沒有完成，可再按一次「分享名片」，或改用下方按鈕複製名片連結。',
        'Sharing did not finish. Tap Share Card again, or copy the card link below.');
    }).finally(finishShare);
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

  // 使用者按「複製名片連結」才複製；複製前再確認名片仍公開。真的複製不了就把連結顯示在頁面上讓人手動複製。
  async function copy() {
    if (copying) return;
    const url = current();
    if (!url) {
      hideFallback();
      trigger.disabled = true;
      say('這張名片目前無法分享。', 'This card cannot be shared right now.');
      return;
    }
    copying = true;
    copyButton.disabled = true;
    try {
      if (await writeClipboard(url)) {
        linkText.hidden = true;
        linkText.value = '';
        say('已複製名片連結。', 'Card link copied.');
        return;
      }
      linkText.value = url;
      linkText.hidden = false;
      say('無法自動複製，請長按下方連結手動複製。', 'Could not copy automatically. Press and hold the link below to copy it.');
      linkText.focus();
      linkText.select();
    } finally {
      copying = false;
      copyButton.disabled = false;
    }
  }

  trigger.onclick = share;
  copyButton.onclick = copy;
  // 名片資料載入完成後才開放按鈕；不公開、停用、草稿或網址不符時維持停用。
  return { ready() {
    trigger.disabled = !current();
  } };
})();
