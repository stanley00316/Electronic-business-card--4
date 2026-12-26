// 只填公開名片專用的 LIFF ID，入口為下方 card.html。留空時不連線，也不借用會員登入設定。
const CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o';
const cardShareFlow = (() => {
  const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const byId = id => document.getElementById(id);
  const dialog = byId('cardShare');
  const line = byId('shareLine');
  const other = byId('shareOther');
  const status = byId('shareStatus');
  const trigger = byId('openCardShare');
  const enabled = /^\d+-[a-zA-Z0-9_-]+$/.test(CARD_SHARE_LIFF_ID);
  const translate = (zh, en) => document.body.classList.contains('lang-en') ? en : zh;
  let initializing;
  let preview;
  let sourceBeforeOpen;
  let busy = false;
  let generation = 0;

  // 只把檢查用的副本轉成半形，保留原本姓名與公司的字形。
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

  // 只取目前語言已公開的純文字。空欄位不回頭查另一種語言、帳號或草稿。
  function plain(value, limit) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/<[^>]*(?:>|$)/g, ' ')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069<>]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (/^(?:-|—)$/.test(text) || containsAddress(text)) return '';
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text;
  }

  // 隱藏的元素也可能回傳完整文字，先確認欄位及外層都可見，再取畫面文字。
  function visibleCompany(selector) {
    const field = document.querySelector('#previewCard > ' + selector);
    if (!field || field.closest('[hidden], [aria-hidden="true"], [inert]')) return '';
    for (let node = field; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' ||
          style.opacity === '0' || style.contentVisibility === 'hidden') return '';
    }
    if (!Array.from(field.getClientRects()).some(rect => rect.width > 0 && rect.height > 0)) return '';
    const text = plain(field.innerText, 32);
    return /^(?:未提供|未設定|[（(]未設定[）)]|[（(]?not set[）)]?)$/i.test(text) ? '' : text;
  }

  function publicCompany() {
    const suffix = translate('Zh', 'En');
    // 舊名片的公司欄沒有 id，改用公司列與目前語言辨認。
    const company = visibleCompany('#companyInfoSection #previewCompanyName' + suffix) ||
      visibleCompany('#companyInfoSection .info-item-company-name .info-value.lang-' + suffix.toLowerCase());
    if (company || suffix !== 'Zh' || __uvacoPublicCardContext.card.is_enterprise !== true) return company;
    return visibleCompany('#trustPanel.show > #trustCompanyRow > #trustCompanyName');
  }

  function current() {
    const context = __uvacoPublicCardContext;
    const card = context?.card;
    const params = new URLSearchParams(location.search);
    const id = params.get('id');
    if (!card || card.is_visible !== true || card.admin_disabled || !uuid.test(id) ||
        params.getAll('id').length !== 1 || ['contact', 'draft', 'preview'].some(key => params.has(key)) ||
        id !== context.userId || card.user_id !== id.toLowerCase() ||
        [card, context.pj].some(item => item?.is_draft || item?.isDraft || item?.draft === true || item?.status === 'draft')) return null;
    const suffix = translate('Zh', 'En');
    const name = plain(context['name' + suffix], 18) || translate('電子名片', 'Digital Card');
    const company = plain(context['company' + suffix], 32);
    const cta = translate('查看電子名片', 'View digital card');
    return { name, company, cta, id, uri: endpoint + '?id=' + id.toLowerCase() + '&openExternalBrowser=1' };
  }

  // 金弧用圓框畫出，不需要圖片網址。整張訊息只有按鈕可開啟名片。
  function message({ name, company, cta, uri }) {
    const arc = (left, color) => ({
      type: 'box', layout: 'vertical', contents: [], position: 'absolute',
      offsetTop: '0px', offsetStart: left, width: '216px', height: '216px',
      cornerRadius: '108px', borderWidth: '1px', borderColor: color
    });
    return {
      type: 'flex', altText: name + ' · ' + cta,
      contents: { type: 'bubble', body: {
        type: 'box', layout: 'vertical', paddingAll: '24px', backgroundColor: '#061939',
        background: { type: 'linearGradient', angle: '135deg', startColor: '#061939', endColor: '#174EDC' },
        contents: [
          arc('78%', '#F5CF81'), arc('81%', '#F5CF8188'),
          { type: 'text', text: '✦　·　✧', color: '#FFDC91', size: 'md' },
          { type: 'text', text: name, color: '#FFFFFF', size: 'xxl', weight: 'bold', wrap: true, margin: 'lg' },
          ...(company ? [{ type: 'text', text: company, color: '#FFFFFF', size: 'md', wrap: true, margin: 'sm' }] : []),
          { type: 'button', style: 'secondary', color: '#FFDA8E', margin: 'xl',
            action: { type: 'uri', label: cta, uri } }
        ]
      } }
    };
  }

  // 一般訪客不下載 LINE。載入或初始化失敗可重試，選人期間則不設倒數，以免重複送出。
  function initialize() {
    if (!initializing) {
      initializing = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(fail, 15000);
        function fail() {
          clearTimeout(timer);
          script.remove();
          reject(new Error('LIFF_INIT'));
        }
        async function start() {
          try {
            await window.liff.init({ liffId: CARD_SHARE_LIFF_ID });
            clearTimeout(timer);
            resolve(window.liff);
          } catch { fail(); }
        }
        if (window.liff) return start();
        script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
        script.referrerPolicy = 'no-referrer';
        script.onload = start;
        script.onerror = fail;
        document.head.appendChild(script);
      }).catch(error => {
        initializing = undefined;
        throw error;
      });
    }
    return initializing;
  }

  // 登入返回只還原預覽，不呼叫選人或傳送。清除一次性參數後才交回原名片流程。
  async function resume() {
    const params = new URLSearchParams(location.search);
    if (params.get('shareLine') !== '1' && !params.has('liff.state')) return '';
    const id = params.get('id');
    let loggedIn = false;
    try {
      if (enabled) loggedIn = (await initialize()).isLoggedIn();
    } catch { /* 仍可查看原名片，並由使用者決定是否重試。 */ }
    if (!uuid.test(id) || params.getAll('id').length !== 1 ||
        ['draft', 'contact', 'preview'].some(key => params.has(key))) return '';
    history.replaceState(null, '', location.pathname + '?id=' + id);
    return loggedIn ? 'choose' : 'retry';
  }

  function controls() {
    line.disabled = busy || !enabled;
    other.disabled = busy;
  }

  function open(notice) {
    if (dialog.open) return;
    const source = current();
    if (!source) return;
    // 開窗後背景暫時不能操作，先固定可見公司名。送出前仍核對原名片與公開狀態。
    sourceBeforeOpen = JSON.stringify(source);
    preview = { ...source, company: source.company || publicCompany() };
    generation++;
    byId('shareHeading').textContent = translate('分享名片', 'Share card');
    byId('shareClose').setAttribute('aria-label', translate('關閉', 'Close'));
    byId('shareName').textContent = preview.name;
    byId('shareCompany').textContent = preview.company;
    byId('shareCompany').hidden = !preview.company;
    byId('shareCta').textContent = preview.cta;
    line.textContent = notice === 'choose' ? translate('選擇 LINE 分享對象', 'Choose recipients in LINE') : translate('分享至 LINE', 'Share to LINE');
    other.textContent = translate('其他方式', 'Other options');
    status.textContent = !enabled ? translate('尚未設定 LINE 分享，請選其他方式。', 'LINE sharing is not configured. Choose another option.')
      : notice === 'retry' ? translate('LINE 登入未完成，請重試。', 'LINE login incomplete. Please retry.')
      : translate('請按下方按鈕選擇分享對象。', 'Use the button below to choose recipients.');
    controls();
    dialog.showModal();
  }

  async function share(useLine) {
    if (!dialog.open || busy || (useLine && !enabled)) return;
    const turn = generation;
    const valid = () => dialog.open && generation === turn && JSON.stringify(current()) === sourceBeforeOpen;
    if (!valid()) return dialog.close();
    busy = true;
    controls();
    const report = (zh, en) => {
      if (turn === generation && dialog.open) status.textContent = translate(zh, en);
    };
    try {
      if (!useLine) {
        dialog.close();
        await shareOtherWays(preview.uri, preview.name);
        return;
      }
      report('正在開啟 LINE…', 'Opening LINE…');
      const sdk = await initialize();
      if (!valid()) return;
      if (!sdk.isLoggedIn()) {
        if (sdk.isInClient()) throw new Error('LOGIN_REQUIRED');
        report('登入後請再按一次選擇對象。', 'After login, tap again to choose recipients.');
        await sdk.login({ redirectUri: endpoint + '?id=' + preview.id + '&shareLine=1' });
        return;
      }
      if (!sdk.isApiAvailable('shareTargetPicker')) {
        report('目前無法選擇對象，請更新 LINE 或選其他方式。', 'Picker unavailable. Update LINE or choose another option.');
        return;
      }
      const result = await sdk.shareTargetPicker([message(preview)]);
      if (result?.status === 'success') report('名片已分享。', 'Card shared.');
      else report('未確認送出，可能已取消。', 'Sharing was cancelled or unconfirmed.');
    } catch {
      report('LINE 分享未完成，請重試或選其他方式。', 'LINE sharing incomplete. Retry or choose another option.');
    } finally {
      busy = false;
      controls();
    }
  }

  trigger.onclick = () => open();
  byId('shareClose').onclick = () => dialog.close();
  line.onclick = () => share(true);
  other.onclick = () => share(false);
  return { resume, ready(notice) {
    trigger.disabled = !current();
    if (!notice || trigger.disabled) return;
    // 登入返回時，名片淡入的第一幀完全透明。等淡入完成再判斷公司欄是否可見。
    const fade = byId('previewCard')?.getAnimations?.().find(animation => animation.animationName === 'slideCard');
    if (!fade) return open(notice);
    const turn = generation;
    const resumePreview = () => {
      if (generation === turn) open(notice);
    };
    fade.finished.then(resumePreview, resumePreview);
  } };
})();
