/* 2026-12-09 收盘对账：按工具公式计算各股当日盈亏 + 账户合计 */
import { readFileSync } from 'node:fs';
const { S } = await import('../../src/core/app-state.js');
const { computePositions } = await import('../../src/core/holdings.js');

S.trades = JSON.parse(readFileSync('backups/trades-d1-20261209.json', 'utf8'));
S.settings = {}; S.positions = []; S.positionsOk = false;
const all = computePositions();

/* 12-09 收盘价/昨收（腾讯行情） */
const px = {
  '000066': [14.61, 13.28],
  '000063': [27.35, 27.50],
  '001339': [57.65, 58.42],
  '600460': [24.36, 24.49],
  '603738': [22.12, 22.55],
  '000422': [8.55, 8.61],
};
const todayStr = '2026-12-09';
let total = 0;
for (const h of all) {
  const t = S.trades.filter(x => x.stock_code === h.code && x.transaction_time.slice(0, 10) === todayStr);
  const [price, prev] = px[h.code] || [null, null];
  let pnl = null, oq = null, bN = 0, sN = 0;
  if (t.length && price != null && prev > 0) {
    let bQ = 0, sQ = 0;
    for (const x of t) {
      const fee = typeof x.fee === 'string' ? JSON.parse(x.fee) : (x.fee || {});
      const f = fee.total || 0;
      if (x.transaction_type === 'buy') { bQ += x.quantity; bN += x.net_amount != null ? Number(x.net_amount) : x.gross_amount + f; }
      else { sQ += x.quantity; sN += x.net_amount != null ? Number(x.net_amount) : x.gross_amount - f; }
    }
    oq = h.qty + sQ - bQ;
    pnl = sN + h.qty * price - bN - oq * prev;
  } else if (!t.length && price != null && prev > 0 && h.qty > 0) {
    pnl = h.qty * (price - prev);
    oq = h.qty;
  }
  if (pnl != null) total += pnl;
  const tDesc = t.map(x => (x.transaction_type === 'buy' ? '+买' : '-卖') + x.quantity + '@' + x.price).join(' ');
  console.log(h.code, (h.name || '').padEnd(4, ' '), '期初→期末 ' + oq + '→' + h.qty, '收盘 ' + price,
    '当日盈亏=' + (pnl == null ? '-' : pnl.toFixed(2)), tDesc);
}
console.log('=== 账户当日盈亏合计（收盘价口径）= ' + total.toFixed(2));
