/* 共享工具层（自 legacy 拆出）——纯函数与 DOM 微件，无业务依赖 */
export const $ = id => document.getElementById(id);

/* ============================================================
   工具
   ============================================================ */
export function toast(msg, type) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'show' + (type ? ' ' + type : '');
  clearTimeout(t._tm);
  t._tm = setTimeout(() => { t.className = ''; }, 2200);
}
export function fmt2(n) { return n == null || isNaN(n) ? '—' : Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
/* v3.8.61 价格类数值固定 3 位小数（原为 maximumFractionDigits:3，会抹掉末尾零，
   使 44.810 显示成 44.81，同一列数字长短不齐）。改为 min=max=3 与 fmt2 同构。
   影响：持仓表成本价、展开区「成本」胶囊、自选锚点价、交易价格文案 —— 均为价格语义，口径统一。 */
export function fmtP(n) { return n == null || isNaN(n) ? '—' : Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }); }
export function fmtPct(n) { return (n > 0 ? '+' : '') + (n * 100).toFixed(2) + '%'; }
/* 成本价格式化：最多 3 位小数（2026-11-12 用户定版：页面展示 3 位足够，
   8 位精度仍完整保留在 positions.cost_price / base_cost 里，只是不再全吐到界面上），
   尾部零裁掉、至少 2 位 */
export function fmtCost(n) {
  if (n == null || isNaN(n)) return '—';
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}
/* v3.23.10 价格显示按品种自适应：场内基金最小报价单位 0.001 元（股票 0.01），
   ETF/LOF 的现价、流水价格、成交均价一律 3 位小数；股票维持 2 位。
   code 缺省/非基金按 2 位处理（调用点拿不到代码时退化为旧行为，不改变现有股票显示）。 */
export function fmtPx(n, code) {
  if (n == null || isNaN(n)) return '—';
  const d = isFundCode(code) ? 3 : 2;
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function pnlCls(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : 'neu'; }
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export function fmtTime(ts, withYear) {
  const d = new Date(ts);
  if (isNaN(d)) return '—';
  const p = n => String(n).padStart(2, '0');
  const base = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return withYear ? `${d.getFullYear()}-${base}` : base;
}
export function nowLocalInput() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function inferMarket(code) {
  if (/^6/.test(code)) return 'sh';
  if (/^5/.test(code)) return 'sh';     // v3.23.9 沪市基金：50 LOF/封基、51/56/58 ETF（此前落到默认 sz，510300 快照拉不到）
  if (/^(0|3)/.test(code)) return 'sz';
  if (/^1[56]/.test(code)) return 'sz'; // 深市基金：159 ETF、16x LOF
  if (/^(4|8|9)/.test(code)) return 'bj';
  return 'sz';
}
/* v3.23.9 基金/ETF 代码判定（A 股股票不存在 5 开头与 15/16 开头，判定无歧义）。
   消费点：K 线全库同步跳过基金（字典并入 ETF 后不额外打 ~1500 次请求）；
   市场热度快照本就按股票前缀过滤，无需再判。 */
export function isFundCode(code) {
  return /^5/.test(String(code || '')) || /^1[56]/.test(String(code || ''));
}
export const MKT_NAME = { sh: '沪市', sz: '深市', bj: '北交所', bse: '北交所' };
