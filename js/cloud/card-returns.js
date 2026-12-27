/* =========================================================================
 * 私人名片回傳與「收到的名片」收件匣
 * 對應資料庫：supabase/migrations/20261227120000_card_returns.sql
 *
 * 白話說明：
 *   - 寄件人由資料庫依登入身分決定；這裡只送「收件人編號」與「按確認時畫面上的我是誰」做防錯核對。
 *   - 不送也不存任何姓名、電話或名片內容。
 *   - 資料庫還沒啟用、網路失敗都回傳清楚的狀態碼，畫面據此顯示「可重試」提示，絕不假裝成功。
 *   - 同時支援 LINE 自訂登入（custom JWT）與一般 Supabase 登入，統一走 getAuthContext。
 * ========================================================================= */
import { getAuthContext } from './session.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function normalizeId(value) {
  const id = String(value || '').trim().toLowerCase();
  return UUID.test(id) ? id : '';
}

// 把資料庫或網路錯誤轉成畫面看得懂的狀態碼。
function classifyError(error) {
  const code = String(error?.code || '');
  const status = Number(error?.status || 0);
  const message = String(error?.message || '');
  // 函式或資料表尚未建立（migration 還沒套用），或管理者暫時撤銷執行權（README 的停用方法）。
  if (code === 'PGRST202' || code === '42883' || code === '42P01' || status === 404 ||
      /could not find the function|does not exist|permission denied for function/i.test(message)) return 'not_enabled';
  if (code === '42501' || code === 'PGRST301' || status === 401 || status === 403 ||
      /not_authenticated|jwt/i.test(message)) return 'not_authenticated';
  return 'network';
}

// 名片內容明確標成草稿時，視同還沒有公開名片（與資料庫規則一致）。
function isDraft(pj) {
  const flag = value => String(value ?? '').toLowerCase() === 'true';
  return pj.status === 'draft' || flag(pj.draft) || flag(pj.isDraft) || flag(pj.is_draft);
}

// 判斷文字顏色是不是「看不見」（透明或透明度 0）；看不見的內容一律不顯示。
function invisibleColor(style) {
  const color = String(style?.color || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!color) return false;
  if (color === 'transparent') return true;
  if (/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/.test(color)) return true;
  const alpha = color.match(/^(?:rgba|hsla)\([^)]*,([0-9.]+%?)\)$/) || color.match(/^(?:rgb|hsl)\([^)]*\/([0-9.]+%?)\)$/);
  return !!alpha && parseFloat(alpha[1]) === 0;
}

const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// 只挑「可以確定本人已公開」的姓名、職稱、公司：
//   - 姓名：任一語言欄有設定就只用該語言欄（不借另一語言、不回填舊姓名）；兩欄都缺才用 cards.name；
//     名字設成透明則視為不公開。
//   - 職稱：只用該語言的文字欄，且不是透明字。
//   - 公司：該語言沒有自訂標語、是文字、看起來不是網址時才顯示；不確定就省略。
function publicFields(card, pj) {
  const styles = pj.fontStyles && typeof pj.fontStyles === 'object' ? pj.fontStyles : {};
  const localeSet = Object.prototype.hasOwnProperty.call(pj, 'nameZh') || Object.prototype.hasOwnProperty.call(pj, 'nameEn');
  const nameHidden = invisibleColor(styles.name);
  const out = {};
  for (const suffix of ['Zh', 'En']) {
    const name = localeSet ? text(pj['name' + suffix], 80) : text(card.name, 80);
    out['name' + suffix] = nameHidden ? '' : name;
    out['title' + suffix] = invisibleColor(styles['title' + suffix]) ? '' : text(pj['title' + suffix], 40);
    const company = text(pj['company' + suffix], 60);
    const hasSlogan = typeof pj['slogans' + suffix + 'Html'] === 'string' && pj['slogans' + suffix + 'Html'].trim() !== '';
    out['company' + suffix] = !hasSlogan && company && !/(?:https?:|www\.|:\/\/)/i.test(company) ? company : '';
  }
  return out;
}

// 目前登入的是誰、有沒有一張仍公開的本人名片（回傳前的確認畫面用）。
// 只讀本人自己的名片；回給畫面的只有確定已公開的姓名、職稱、公司，不含電話、Email 或其他內容。
export async function getMyCardReturnIdentity() {
  let ctx;
  try {
    ctx = await getAuthContext();
  } catch (_e) {
    return { ok: false, reason: 'network' };
  }
  if (!ctx || !ctx.ok) return { ok: false, reason: 'not_authenticated' };
  const userId = normalizeId(ctx.userId);
  if (!userId) return { ok: false, reason: 'not_authenticated' };
  try {
    const { data, error } = await ctx.client
      .from('cards')
      .select('user_id,name,is_visible,admin_disabled,profile_json')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) return { ok: false, reason: classifyError(error), userId };
    const pj = data && data.profile_json && typeof data.profile_json === 'object' && !Array.isArray(data.profile_json)
      ? data.profile_json : {};
    const hasPublicCard = !!data && data.is_visible === true && !data.admin_disabled && !isDraft(pj);
    const empty = { nameZh: '', nameEn: '', titleZh: '', titleEn: '', companyZh: '', companyEn: '' };
    return {
      ok: true,
      userId,
      hasCard: !!data,
      hasPublicCard,
      ...(hasPublicCard ? publicFields(data, pj) : empty)
    };
  } catch (_e) {
    return { ok: false, reason: 'network', userId };
  }
}

// 回傳我的名片給 recipientUserId。expectedSenderUserId 是確認畫面顯示時的登入者，
// 若送出當下登入帳號已不同，前端與資料庫都會拒絕，避免用錯帳號寄出。
export async function returnMyCard(recipientUserId, expectedSenderUserId) {
  const recipient = normalizeId(recipientUserId);
  const expected = normalizeId(expectedSenderUserId);
  if (!recipient) return { ok: false, status: 'recipient_unavailable' };
  if (!expected) return { ok: false, status: 'account_changed' };
  let ctx;
  try {
    ctx = await getAuthContext();
  } catch (_e) {
    return { ok: false, status: 'network' };
  }
  if (!ctx || !ctx.ok) return { ok: false, status: 'not_authenticated' };
  if (normalizeId(ctx.userId) !== expected) return { ok: false, status: 'account_changed' };
  if (recipient === expected) return { ok: false, status: 'self' };
  try {
    const { data, error } = await ctx.client.rpc('return_my_card', {
      p_recipient: recipient,
      p_expected_sender: expected
    });
    if (error) return { ok: false, status: classifyError(error) };
    const status = typeof data === 'string' ? data : '';
    const known = ['sent', 'already_sent', 'not_authenticated', 'account_changed', 'no_public_card',
      'recipient_unavailable', 'self', 'rate_limited'];
    if (!known.includes(status)) return { ok: false, status: 'network' };
    return { ok: status === 'sent' || status === 'already_sent', status };
  } catch (_e) {
    return { ok: false, status: 'network' };
  }
}

// 讀取「我收到的名片」。box：'inbox'＝新收到、'saved'＝已收存。
// 回傳 userId 讓畫面確認讀回來時登入者沒有換人，換人就丟掉結果、不顯示別人的清單。
// 分頁：每頁 8 筆，向資料庫多要 1 筆，用來判斷「還有沒有下一頁」。
export const RECEIVED_PAGE_SIZE = 8;
export async function getReceivedCards(box = 'inbox', page = 0) {
  const safeBox = box === 'saved' ? 'saved' : 'inbox';
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 10000) : 0;
  let ctx;
  try {
    ctx = await getAuthContext();
  } catch (_e) {
    return { ok: false, reason: 'network', items: [] };
  }
  if (!ctx || !ctx.ok) return { ok: false, reason: 'not_authenticated', items: [] };
  const userId = normalizeId(ctx.userId);
  try {
    const { data, error } = await ctx.client.rpc('list_my_received_cards', {
      p_box: safeBox, p_limit: RECEIVED_PAGE_SIZE + 1, p_offset: safePage * RECEIVED_PAGE_SIZE
    });
    if (error) return { ok: false, reason: classifyError(error), items: [], userId };
    const rows = Array.isArray(data) ? data : [];
    const hasMore = rows.length > RECEIVED_PAGE_SIZE;
    const items = rows.slice(0, RECEIVED_PAGE_SIZE)
      .map(row => ({
        returnId: normalizeId(row?.return_id),
        senderUserId: normalizeId(row?.sender_user_id),
        nameZh: String(row?.sender_name_zh || '').slice(0, 80),
        nameEn: String(row?.sender_name_en || '').slice(0, 80),
        status: row?.status === 'saved' ? 'saved' : 'new',
        receivedAt: String(row?.received_at || '')
      }))
      .filter(item => item.returnId && item.senderUserId);
    return { ok: true, items, userId, box: safeBox, page: safePage, hasMore };
  } catch (_e) {
    return { ok: false, reason: 'network', items: [], userId };
  }
}

// 收件人收存（saved）、移除（removed）或移回收件匣（new）。
export async function setReceivedCardStatus(returnId, status) {
  const id = normalizeId(returnId);
  if (!id || !['new', 'saved', 'removed'].includes(status)) return { ok: false, status: 'invalid' };
  let ctx;
  try {
    ctx = await getAuthContext();
  } catch (_e) {
    return { ok: false, status: 'network' };
  }
  if (!ctx || !ctx.ok) return { ok: false, status: 'not_authenticated' };
  try {
    const { data, error } = await ctx.client.rpc('set_received_card_status', { p_return_id: id, p_status: status });
    if (error) return { ok: false, status: classifyError(error) };
    return { ok: data === 'ok', status: typeof data === 'string' ? data : 'network' };
  } catch (_e) {
    return { ok: false, status: 'network' };
  }
}
