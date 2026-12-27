// 只填公開名片專用的 LIFF ID，入口為下方 card.html。留空時不連線，也不借用會員登入設定。
const CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o';
const cardShareFlow = (() => {
  const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  // 右上角的品牌小字固定四個繁中字，中英文都一樣；它只是裝飾，絕不拿來當任職公司。
  const BRAND = '曜鼎科技';
  const STARS = '✦　·　✧';
  // 藍金配色：預覽（css/card-share.css）與 LINE 訊息用同一組顏色。
  const GOLD = '#FFDC91';
  const LIMIT = { name: 18, title: 40, company: 60 };
  const byId = id => document.getElementById(id);
  const dialog = byId('cardShare');
  const line = byId('shareLine');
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
    for (const child of root.children) {
      const style = getComputedStyle(child);
      if (style.display === 'none') continue;
      if (concealed(style) || child.hidden || child.inert || child.getAttribute('aria-hidden') === 'true' ||
          style.fontSize === '0px' || transparentText(style)) {
        if (child.innerText?.trim()) return true;
      }
      if (hasConcealedText(child)) return true;
    }
    return false;
  }

  function visibleText(field) {
    if (!field || field.closest('[hidden], [aria-hidden="true"], [inert]')) return '';
    for (let node = field; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (concealed(style) || (node === field && transparentText(style))) return '';
    }
    if (!Array.from(field.getClientRects()).some(rect => rect.width > 0 && rect.height > 0)) return '';
    if (hasConcealedText(field)) return '';
    return field.innerText || '';
  }

  // 「未設定」「未提供」等佔位字（可含全形或半形括號）不算真的資料。
  function filled(value, limit) {
    const text = plain(value, limit);
    return /^[（(]?\s*(?:未提供|未設定|未填寫|未填|尚未設定|not set|not provided|n\/a)\s*[）)]?$/i.test(text) ? '' : text;
  }

  function companyText(value) {
    return filled(value, LIMIT.company);
  }

  // 只讀名片上同語言、真的看得到的那一格；找不到這一格就當作看不到，不預設允許。
  function shownText(selector) {
    return visibleText(document.querySelector(selector)).trim();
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
    const canonical = __uvacoPublicCardContext.pj?.companyCanonical;
    if (typeof canonical !== 'string' || !canonical.trim()) return '';
    const section = document.querySelector('#companyInfoSection');
    const lines = visibleText(section).split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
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
    if (company || suffix !== 'Zh' || __uvacoPublicCardContext.card.is_enterprise !== true) return company;
    return visibleCompany('#trustPanel.show > #trustCompanyRow > #trustCompanyName');
  }

  // 職稱只在名片上同語言那一行真的看得到時才帶入；被隱藏、透明或沒顯示就整行省略，不留空行。
  function publicTitle(title, suffix) {
    if (!title) return '';
    return shownText('#previewCard > #viewerTitle' + suffix) ? title : '';
  }

  // 姓名在名片上被明確隱藏（或找不到）時，只顯示通用的「電子名片」。
  function publicName(source) {
    const name = filled(__uvacoPublicCardContext['name' + source.suffix], LIMIT.name);
    return name && shownText('#previewCard > #viewerName' + source.suffix) ? name : translate('電子名片', 'Digital Card');
  }

  // 主資料公司要在同語言畫面上看得到才用；否則只從同語言可見的公開公司欄核對或取回。
  function previewCompany(source) {
    // 用未截短的全文和畫面比對，長公司名才不會因截短而比對失敗。
    const full = filled(__uvacoPublicCardContext['company' + source.suffix], Infinity);
    return source.company && mainCompanyShown(full, source.suffix) ? source.company : publicCompany(source.suffix);
  }

  // 只讀名片資料與網址，不讀畫面；預覽開啟後背景不能操作，送出前仍能用它核對同一張名片與語言。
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
    const name = filled(context['name' + suffix], LIMIT.name) || translate('電子名片', 'Digital Card');
    const title = filled(context['title' + suffix], LIMIT.title);
    const company = companyText(context['company' + suffix]);
    const cta = translate('查看電子名片', 'View digital card');
    return { suffix, name, title, company, cta, id, uri: endpoint + '?id=' + id.toLowerCase() + '&openExternalBrowser=1' };
  }

  // 一張藍金卡片：頂列星點與品牌、姓名、金色職稱、公司、金色按鈕。
  // 金弧用圓框畫出並往下移，避開右上角品牌；整張訊息只有按鈕可開啟名片。
  function message({ name, title, company, cta, uri }) {
    const arc = (left, color) => ({
      type: 'box', layout: 'vertical', contents: [], position: 'absolute',
      offsetTop: '64px', offsetStart: left, width: '216px', height: '216px',
      cornerRadius: '108px', borderWidth: '1px', borderColor: color
    });
    return {
      type: 'flex', altText: name + ' · ' + cta,
      contents: { type: 'bubble', body: {
        type: 'box', layout: 'vertical', paddingAll: '24px', backgroundColor: '#061939',
        background: { type: 'linearGradient', angle: '135deg', startColor: '#061939', endColor: '#174EDC' },
        contents: [
          arc('78%', '#F5CF81'), arc('81%', '#F5CF8188'),
          { type: 'box', layout: 'horizontal', contents: [
            { type: 'text', text: STARS, color: GOLD, size: 'md', flex: 1, gravity: 'center' },
            { type: 'text', text: BRAND, color: GOLD, size: 'xs', flex: 0, align: 'end', gravity: 'center' }
          ] },
          // 文字區右側留白，長職稱、長公司換行時不會壓到金弧（預覽同樣限制寬度）。
          { type: 'box', layout: 'vertical', margin: 'lg', paddingEnd: '20%', contents: [
            { type: 'text', text: name, color: '#FFFFFF', size: 'xxl', weight: 'bold', wrap: true },
            ...(title ? [{ type: 'text', text: title, color: GOLD, size: 'md', weight: 'bold', wrap: true, margin: 'md' }] : []),
            ...(company ? [{ type: 'text', text: company, color: '#FFFFFF', size: 'sm', wrap: true, margin: 'sm' }] : [])
          ] },
          { type: 'button', style: 'secondary', color: '#FFDA8E', margin: 'xl',
            action: { type: 'uri', label: cta, uri } }
        ]
      } }
    };
  }

  // 一般訪客不下載 LINE。下載與初始化失敗分開回報，選人期間則不設倒數，以免重複送出。
  function initialize() {
    if (!initializing) {
      initializing = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => fail('LIFF_LOAD'), 15000);
        function fail(code) {
          clearTimeout(timer);
          script.remove();
          reject(new Error(code));
        }
        async function start() {
          try {
            await window.liff.init({ liffId: CARD_SHARE_LIFF_ID });
            clearTimeout(timer);
            resolve(window.liff);
          } catch { fail('LIFF_INIT'); }
        }
        if (window.liff) return start();
        script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
        script.referrerPolicy = 'no-referrer';
        script.onload = () => (window.liff ? start() : fail('LIFF_LOAD'));
        script.onerror = () => fail('LIFF_LOAD');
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
  }

  // 預覽與送出的內容來自同一份資料；空白的職稱、公司整行隱藏。
  function paint(data) {
    byId('shareStars').textContent = STARS;
    byId('shareBrand').textContent = BRAND;
    byId('shareName').textContent = data.name;
    for (const [key, value] of [['shareTitle', data.title], ['shareCompany', data.company]]) {
      byId(key).textContent = value;
      byId(key).hidden = !value;
    }
    byId('shareCta').textContent = data.cta;
  }

  function open(notice) {
    if (dialog.open) return;
    const source = current();
    if (!source) return;
    // 開窗後背景暫時不能操作，先固定畫面上看得到的職稱與公司。送出前仍核對原名片與公開狀態。
    sourceBeforeOpen = JSON.stringify(source);
    preview = { ...source, name: publicName(source), title: publicTitle(source.title, source.suffix),
      company: previewCompany(source) };
    generation++;
    byId('shareHeading').textContent = translate('分享名片', 'Share card');
    byId('shareClose').setAttribute('aria-label', translate('關閉', 'Close'));
    paint(preview);
    line.textContent = translate('選擇 LINE 分享對象', 'Choose LINE recipients');
    status.textContent = !enabled ? translate('LINE 分享尚未設定，暫時無法分享。', 'LINE sharing is not set up yet.')
      : notice === 'retry' ? translate('LINE 登入未完成，請再按一次重試，或按 × 關閉。', 'LINE login was not completed. Tap again to retry, or × to close.')
      : notice === 'choose' ? translate('已登入 LINE，請按下方按鈕選擇分享對象。', 'Signed in to LINE. Tap the button below to choose recipients.')
      : translate('請按下方按鈕選擇分享對象。', 'Tap the button below to choose recipients.');
    controls();
    dialog.showModal();
  }

  // 名片剛載入時會淡入，第一幀完全透明。等淡入完成才讀取可見的職稱與公司。
  function openWhenSettled(notice) {
    const fade = byId('previewCard')?.getAnimations?.().find(animation => animation.animationName === 'slideCard');
    if (!fade) return open(notice);
    const turn = generation;
    const resumePreview = () => {
      if (generation === turn) open(notice);
    };
    fade.finished.then(resumePreview, resumePreview);
  }

  async function share() {
    if (!dialog.open || busy || !enabled) return;
    const turn = generation;
    // 名片資料、語言或網址只要和開窗時不同，就關閉預覽，不送出可能已經過時的內容。
    const valid = () => dialog.open && generation === turn && JSON.stringify(current()) === sourceBeforeOpen;
    if (!valid()) return dialog.close();
    busy = true;
    controls();
    const report = (zh, en) => {
      if (turn === generation && dialog.open) status.textContent = translate(zh, en);
    };
    try {
      report('正在開啟 LINE…', 'Opening LINE…');
      const sdk = await initialize();
      if (!valid()) return;
      if (!sdk.isLoggedIn()) {
        if (sdk.isInClient()) throw new Error('LOGIN_REQUIRED');
        report('正在前往 LINE 登入，回來後請再按一次選擇對象。', 'Opening LINE login. After you return, tap again to choose recipients.');
        await sdk.login({ redirectUri: endpoint + '?id=' + preview.id + '&shareLine=1' });
        return;
      }
      if (!sdk.isApiAvailable('shareTargetPicker')) {
        report('這個 LINE 版本無法選擇對象，請更新 LINE 後再按一次重試，或按 × 關閉。', 'This LINE version cannot choose recipients. Update LINE and tap again, or × to close.');
        return;
      }
      const result = await sdk.shareTargetPicker([message(preview)]);
      if (result?.status === 'success') report('名片已分享。', 'Card shared.');
      else report('沒有送出（已取消）。可再按一次選擇對象，或按 × 關閉。', 'Nothing was sent (cancelled). Tap again to choose recipients, or × to close.');
    } catch (error) {
      if (error?.message === 'LIFF_LOAD') {
        report('無法下載 LINE 分享元件，請確認網路後再按一次重試，或按 × 關閉。', 'Could not load LINE sharing. Check your connection and tap again, or × to close.');
      } else {
        report('LINE 分享未完成，請再按一次重試，或按 × 關閉。', 'LINE sharing was not completed. Tap again to retry, or × to close.');
      }
    } finally {
      busy = false;
      controls();
    }
  }

  trigger.onclick = () => openWhenSettled();
  byId('shareClose').onclick = () => dialog.close();
  line.onclick = () => share();
  return { resume, ready(notice) {
    trigger.disabled = !current();
    if (!notice || trigger.disabled) return;
    openWhenSettled(notice);
  } };
})();
