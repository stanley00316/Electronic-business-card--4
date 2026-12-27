// 公開名片「交換名片」共用的安全守門員：只讀取名片上「真的公開、看得到」的資料。
// 沿用 046c094 藍金版的公開欄位可見性守則（含舊格式公司欄、自訂公司文字、透明字與隱藏欄位），
// 另外負責：確認這張名片可以交換、產生乾淨網址、找出本人公開的個人 LINE 加友連結。
// 名片內容可能含使用者自訂的 HTML／CSS，這裡只讀文字，絕不把內容當 HTML 放回畫面。
const cardSharePublic = (() => {
  // 固定分享原專案的正式公開名片網址，避免把測試站或其他網域的網址分享出去。
  const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  // 右上角的平台小字：只是平台說明，中英文都一樣，絕不拿來當任職公司。
  const PLATFORM = '平台由曜鼎科技提供';
  const LIMIT = { name: 18, title: 40, company: 60 };
  const english = () => document.body.classList.contains('lang-en');
  const translate = (zh, en) => english() ? en : zh;

  function context() {
    return typeof __uvacoPublicCardContext === 'undefined' ? null : __uvacoPublicCardContext;
  }

  // 這張名片能不能交換：必須公開、沒被停用、不是草稿或私人預覽，而且網址只有一個與名片相符的 id。
  // 回傳名片主人編號（小寫），不符合就回傳空字串。
  function cardId() {
    const ctx = context();
    const card = ctx?.card;
    const id = ctx?.userId;
    const params = new URLSearchParams(location.search);
    const ids = params.getAll('id');
    if (!card || card.is_visible !== true || card.admin_disabled || typeof id !== 'string' || !uuid.test(id) ||
        card.user_id !== id.toLowerCase() || ids.length !== 1 || ids[0] !== id ||
        ['contact', 'draft', 'preview'].some(key => params.has(key)) ||
        [card, ctx.pj].some(item => item?.is_draft || item?.isDraft || item?.draft === true || item?.status === 'draft')) return '';
    return id.toLowerCase();
  }

  // 乾淨的公開名片網址：只留 id，不帶問候語、標題、#、openExternalBrowser 或其他參數。
  function cleanUrl() {
    const id = cardId();
    return id ? endpoint + '?id=' + id : '';
  }

  // 只把檢查用的副本轉成半形，保留原本姓名與公司的字形。含網址、網域或 IP 的文字一律不帶入。
  function containsAddress(text) {
    const normalized = text.normalize('NFKC').replace(/。/g, '.');
    if (/(?:[a-z][\w+.-]*:\/\/|www\.|javascript:|data:)/i.test(normalized)) return true;
    // 四段數字都在 0～255 才視為 IPv4。IPv6 交給瀏覽器辨認，避免誤擋時間等數字。
    for (const [, ip] of normalized.matchAll(/(?:^|\D)(\d{1,3}(?:\.\d{1,3}){3})(?!\d)/g)) {
      if (ip.split('.').every(part => Number(part) <= 255)) return true;
    }
    for (const [candidate] of normalized.matchAll(/[a-f0-9:]+/gi)) {
      if (candidate.length > 39 || candidate.indexOf(':') === candidate.lastIndexOf(':')) continue;
      try {
        new URL('https://[' + candidate + ']/');
        return true;
      } catch { /* 不是有效的 IPv6。 */ }
    }
    // 只排除獨立的常用縮寫，後面接路徑或其他網域時仍要攔截。
    const hostText = normalized.replace(/\b(?:Co\.Ltd|(?:Dr|Mr|Mrs|Ms)\.[A-Z][a-z]+)\.?(?=\s|$|[,，)])/g, ' ');
    return /[\p{L}\p{N}]\.(?:[a-z]{2,}\b|xn--[a-z0-9-]+|(?:台灣|台湾|中國|中国|香港|澳門|澳门|公司|网络|網絡|网址|網址|中文网|在线|在線|商城)(?![\p{Script=Han}]))/iu.test(hostText);
  }

  // 只取純文字：去掉標籤與控制字元，過長截斷。
  function plain(value, limit) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/<[^>]*(?:>|$)/g, ' ')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069<>]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (/^(?:-|—)$/.test(text) || containsAddress(text)) return '';
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text;
  }

  // 「未設定」「未提供」等佔位字（可含全形或半形括號）不算真的資料。
  function filled(value, limit) {
    const text = plain(value, limit);
    return /^[（(]?\s*(?:未提供|未設定|未填寫|未填|尚未設定|not set|not provided|n\/a)\s*[）)]?$/i.test(text) ? '' : text;
  }

  // Safari 的隱藏元素也可能回傳文字。只排除明確隱藏的樣式，不要求每層都有自己的方框。
  function concealed(style) {
    return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
      style.opacity === '0' || style.contentVisibility === 'hidden';
  }

  // 只看文字色的透明度，不能把可見紅色的最後一個色碼 0 當成全透明。
  function transparentText(style) {
    const color = (style.color || '').trim();
    if (color === 'transparent') return true;
    const alpha = color.match(/^(?:rgba?\([^,]+,[^,]+,[^,]+,|[^/]+\/)\s*([\d.]+)%?\s*\)$/i);
    return !!alpha && Number(alpha[1]) === 0;
  }

  // innerText 會排除 display:none，但透明或標記為不公開的文字仍可能混在其中。
  function hasConcealedText(root) {
    for (const child of root.children || []) {
      const style = getComputedStyle(child);
      if (style.display === 'none') continue;
      if (concealed(style) || child.hidden || child.inert || child.getAttribute?.('aria-hidden') === 'true' ||
          style.fontSize === '0px' || transparentText(style)) {
        if (child.innerText?.trim()) return true;
      }
      if (hasConcealedText(child)) return true;
    }
    return false;
  }

  // 元素本身與所有上層都沒被隱藏，而且畫面上真的有大小，才算「看得到」。
  function shown(field) {
    if (!field || field.closest?.('[hidden], [aria-hidden="true"], [inert]')) return false;
    for (let node = field; node; node = node.parentElement) {
      if (concealed(getComputedStyle(node))) return false;
    }
    return Array.from(field.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
  }

  function visibleText(field) {
    if (!shown(field) || transparentText(getComputedStyle(field)) || hasConcealedText(field)) return '';
    return field.innerText || '';
  }

  function shownText(selector) {
    return visibleText(document.querySelector(selector)).trim();
  }

  function companyText(value) {
    return filled(value, LIMIT.company);
  }

  // 主資料的公司要在畫面上確實出現：預設標語裡的公司粗體字，或自訂標語中完全相同的一整行。
  function mainCompanyShown(company, suffix) {
    if (!company) return false;
    if (shownText('#previewCard #viewerCompanyStrong' + suffix) === company) return true;
    return shownText('#previewCard > #viewerSlogans' + suffix).split(/\r\n?|\n/)
      .some(line => line.trim() === company);
  }

  function visibleCompany(selector) {
    return companyText(visibleText(document.querySelector('#previewCard > ' + selector)));
  }

  // 舊格式沒有固定欄位。正式名稱只拿來核對，絕不直接拿它填入分享內容。
  function companyFromLabel(suffix) {
    const canonical = context()?.pj?.companyCanonical;
    if (typeof canonical !== 'string' || !canonical.trim()) return '';
    const lines = visibleText(document.querySelector('#companyInfoSection')).split(/\r\n?|\n/)
      .map(line => line.trim()).filter(Boolean);
    const label = suffix === 'Zh' ? /^公司名稱\s*[:：]\s*(.*)$/ : /^Company\s+Name\s*[:：]\s*(.*)$/i;
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(label);
      if (!match) continue;
      const candidate = match[1] || lines[i + 1];
      // 先核對整行，再套用網址過濾與長度限制，避免只比到相同的開頭。
      if (candidate === canonical.trim()) return companyText(candidate);
    }
    return '';
  }

  function publicCompany(suffix) {
    // 舊名片的公司欄沒有 id，改用公司列與目前語言辨認。
    const company = visibleCompany('#companyInfoSection #previewCompanyName' + suffix) ||
      visibleCompany('#companyInfoSection .info-item-company-name .info-value.lang-' + suffix.toLowerCase()) ||
      companyFromLabel(suffix);
    if (company || suffix !== 'Zh' || context()?.card?.is_enterprise !== true) return company;
    return visibleCompany('#trustPanel.show > #trustCompanyRow > #trustCompanyName');
  }

  // 目前語言、畫面上真的看得到的姓名／職稱／公司。看不到就省略（姓名改顯示通用的「電子名片」）。
  // 只在名片可交換時回傳；開啟交換面板前呼叫，固定成一份資料讓預覽與 LINE 訊息完全一致。
  function snapshot() {
    const id = cardId();
    if (!id) return null;
    const ctx = context();
    const suffix = translate('Zh', 'En');
    const rawName = filled(ctx['name' + suffix], LIMIT.name);
    const name = rawName && shownText('#previewCard > #viewerName' + suffix) ? rawName : translate('電子名片', 'Digital Card');
    const rawTitle = filled(ctx['title' + suffix], LIMIT.title);
    const title = rawTitle && shownText('#previewCard > #viewerTitle' + suffix) ? rawTitle : '';
    // 用未截短的全文和畫面比對，長公司名才不會因截短而比對失敗。
    const fullCompany = filled(ctx['company' + suffix], Infinity);
    const mainCompany = companyText(ctx['company' + suffix]);
    const company = mainCompany && mainCompanyShown(fullCompany, suffix) ? mainCompany : publicCompany(suffix);
    return {
      id, suffix, name, title, company, platform: PLATFORM,
      cta: translate('查看電子名片', 'View digital card'),
      url: endpoint + '?id=' + id
    };
  }

  // 嚴格檢查個人 LINE 加友連結：只接受 https://line.me/ti/p/… 或 /R/ti/p/…，
  // 排除官方帳號（@ 開頭）、假網域、帳密、連接埠、其他通訊協定與奇怪字元。合格時回傳整理過的乾淨網址。
  function personalLineUrl(href) {
    if (typeof href !== 'string' || href.length > 300) return '';
    let url;
    try { url = new URL(href.trim()); } catch { return ''; }
    if (url.protocol !== 'https:' || url.hostname !== 'line.me' || url.port || url.username || url.password) return '';
    const match = url.pathname.match(/^\/(?:R\/)?ti\/p\/([^/]+)\/?$/);
    if (!match) return '';
    let token;
    try { token = decodeURIComponent(match[1]); } catch { return ''; }
    if (!/^~?[A-Za-z0-9._-]{2,64}$/.test(token)) return '';
    return 'https://line.me/ti/p/' + token;
  }

  // 名片主人公開、畫面上看得到的「個人 LINE」按鈕（不是官方 LINE），連結合格才回傳。
  function personalLine() {
    if (!cardId()) return '';
    for (const link of document.querySelectorAll('#viewerContacts a[data-contact-type="line"]')) {
      if (!shown(link)) continue;
      const url = personalLineUrl(link.getAttribute('href'));
      if (url) return url;
    }
    return '';
  }

  // 「留下資料」表單裡還有沒送出的內容嗎？要離開本頁（登入）前先提醒，避免草稿丟失。
  function hasUnsentLead() {
    return ['leadName', 'leadPhone', 'leadLine', 'leadEmail', 'leadNeed']
      .some(id => String(document.getElementById(id)?.value || '').trim());
  }

  return { endpoint, PLATFORM, cardId, cleanUrl, snapshot, personalLine, personalLineUrl, hasUnsentLead, translate };
})();
