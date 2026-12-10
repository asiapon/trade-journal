import { describe, it, expect, beforeEach } from 'vitest';
import { computeHoldings } from '../src/core/holdings.js';
import { S } from '../src/core/app-state.js';

/* 交易记录最小构造：费用显式置 0，聚焦配对与盈亏口径本身 */
let idSeq = 0;
function tr(type, code, price, qty, time, extra = {}) {
  const gross = price * qty;
  return {
    id: ++idSeq, transaction_type: type, stock_code: code,
    stock_name: '股' + code, market: 'sh',
    quantity: qty, price, gross_amount: gross,
    fee: { total: 0 }, net_amount: gross,
    transaction_time: time, note: '', ...extra
  };
}

beforeEach(() => { S.trades = []; idSeq = 0; });

describe('computeHoldings 当日配对池（v3.22.1 跨股票隔离修复）', () => {
  it('做 T：当日买 11.20 / 卖 11.52，当笔盈亏 = +160，不拿隔夜老仓成本比', () => {
    S.trades = [
      tr('buy', '000066', 15.30, 1000, '2026-11-03T10:00:00'),   // 隔夜老仓（高成本）
      tr('buy', '000066', 11.20, 500, '2026-11-04T13:05:00'),
      tr('sell', '000066', 11.52, 500, '2026-11-04T14:46:00'),
    ];
    const h = computeHoldings().find(x => x.code === '000066');
    const sellEv = h.timeline.find(e => e.t.transaction_type === 'sell');
    expect(sellEv.realizedOp).toBeCloseTo(500 * (11.52 - 11.20), 2);   // +160
    // 整轮口径按卖出时点的加权成本（含当日买入）：(15300+5600)/1500 = 13.933
    // → 5760 − 500×13.933 = −1206.67
    expect(sellEv.realized).toBeCloseTo(5760 - 500 * ((15300 + 5600) / 1500), 2);
  });

  it('跨股票隔离：同日买 A 又买 B，卖 A 不得配上 B 的买入成本（-6,633.89 回归用例）', () => {
    S.trades = [
      tr('buy', '000066', 11.20, 500, '2026-11-04T13:05:00'),    // A：5,600
      tr('buy', '600999', 38.30, 500, '2026-11-04T13:40:00'),    // B：19,150（高价新仓）
      tr('sell', '000066', 11.52, 500, '2026-11-04T14:46:00'),   // 卖 A
    ];
    const a = computeHoldings().find(x => x.code === '000066');
    const sellEv = a.timeline.find(e => e.t.transaction_type === 'sell');
    expect(sellEv.realizedOp).toBeCloseTo(500 * (11.52 - 11.20), 2);   // +160
    // 旧 bug 下 avgDay = (5600+19150)/1000 = 24.75 → realizedOp ≈ −6,615
  });

  it('跨日重置：昨日买入池不参与今日卖出配对', () => {
    S.trades = [
      tr('buy', '000066', 20.00, 500, '2026-11-03T10:00:00'),
      tr('sell', '000066', 11.52, 500, '2026-11-04T14:46:00'),   // 隔日卖出，无当日池
    ];
    const h = computeHoldings().find(x => x.code === '000066');
    const sellEv = h.timeline.find(e => e.t.transaction_type === 'sell');
    expect(sellEv.realizedOp).toBeCloseTo(5760 - 500 * 20.00, 2);      // 回落整轮口径
  });

  it('当日买入量不足卖出量：缺口部分回落历史加权成本', () => {
    S.trades = [
      tr('buy', '000066', 20.00, 1000, '2026-11-03T10:00:00'),
      tr('buy', '000066', 11.20, 200, '2026-11-04T13:05:00'),
      tr('sell', '000066', 11.52, 500, '2026-11-04T14:46:00'),
    ];
    const h = computeHoldings().find(x => x.code === '000066');
    const sellEv = h.timeline.find(e => e.t.transaction_type === 'sell');
    // 200 股配当日 11.20 + 300 股配卖出时点加权成本：
    // 加权 = (20000+2240)/1200 = 18.533 → 200×0.32 + 300×(11.52−18.533) = −2040
    expect(sellEv.realizedOp)
      .toBeCloseTo(200 * (11.52 - 11.20) + 300 * (11.52 - (20000 + 2240) / 1200), 2);
  });

  it('持仓与加权成本不受配对池影响（权威口径回归）', () => {
    S.trades = [
      tr('buy', '000066', 11.20, 500, '2026-11-04T13:05:00'),
      tr('sell', '000066', 11.52, 500, '2026-11-04T14:46:00'),
      tr('buy', '600999', 38.30, 500, '2026-11-04T13:40:00'),
    ];
    const list = computeHoldings();
    const a = list.find(x => x.code === '000066');
    const b = list.find(x => x.code === '600999');
    expect(a.qty).toBe(0);
    expect(a.realized).toBeCloseTo(500 * (11.52 - 11.20), 2);          // 清仓全落地
    expect(b.qty).toBe(500);
    expect(b.costValue).toBeCloseTo(38.30 * 500, 2);
  });
});

/* ============================================================
   v3.23.0 持仓基线层 computePositions
   v3.23.3 基线存储并入 positions 表（is_base=1 行 + base_qty/base_cost 快照），
   settings.pos_base 仅作旧后端回退。
   ============================================================ */
import { computePositions } from '../src/core/holdings.js';

/* positions 表基线行最小构造（is_base=1，base_qty/base_cost=基线点快照） */
function baseRow(code, name, market, qty, cost, date) {
  return {
    id: 900 + qty, stock_code: code, stock_name: name, market,
    qty, cost_price: cost, cost_value: qty * cost, diluted_cost: qty * cost,
    realized: 0, realized_op: 0, is_base: 1, base_date: date,
    base_qty: qty, base_cost: cost, updated_at: 'x'
  };
}

describe('computePositions 持仓基线层', () => {
  beforeEach(() => { S.settings = {}; S.positions = []; S.positionsOk = true; });

  it('无基线时与纯流水 computeHoldings 完全一致', () => {
    S.trades = [tr('buy', '600001', 10.00, 1000, '2026-11-01T10:00:00')];
    const a = computeHoldings().find(x => x.code === '600001');
    const b = computePositions().find(x => x.code === '600001');
    expect(b.qty).toBe(a.qty);
    expect(b.costValue).toBeCloseTo(a.costValue, 6);
  });

  it('基线种子：数量+成本价（8 位小数精度完整保留）', () => {
    S.positions = [baseRow('600001', '测试甲', 'sh', 1000, 5.71012345, '2026-11-10')];
    const h = computePositions().find(x => x.code === '600001');
    expect(h.qty).toBe(1000);
    expect(h.costValue / h.qty).toBeCloseTo(5.71012345, 10);   // 不做 2 位截断
    expect(h.isBase).toBe(true);
  });

  it('旧后端回退：positionsOk=false 时仍读 settings.pos_base（v3.23.0 兼容）', () => {
    S.positionsOk = false;
    S.settings = { pos_base: [{ stock_code: '600001', stock_name: '测试甲', market: 'sh', qty: 1000, costPrice: 5.71012345, base_date: '2026-11-10' }] };
    const h = computePositions().find(x => x.code === '600001');
    expect(h.qty).toBe(1000);
    expect(h.costValue / h.qty).toBeCloseTo(5.71012345, 10);
    expect(h.isBase).toBe(true);
  });

  it('基线日期当天及更早的流水被忽略，之后的流水自动叠加', () => {
    S.positions = [baseRow('600001', '测试甲', 'sh', 1000, 5.71012345, '2026-11-10')];
    S.trades = [
      tr('buy', '600001', 99.00, 5000, '2026-11-09T10:00:00'),  // 基线前的历史流水：不参与
      tr('buy', '600001', 6.00, 500, '2026-11-11T10:00:00'),    // 基线后：加权叠加
    ];
    const h = computePositions().find(x => x.code === '600001');
    expect(h.qty).toBe(1500);
    expect(h.costValue).toBeCloseTo(1000 * 5.71012345 + 500 * 6.00, 6);
    // 卖出与当日买入同天 → 先走当日买入池配对：300×(6.50−6.00) = +150
    S.trades.push(tr('sell', '600001', 6.50, 300, '2026-11-11T14:00:00'));
    const h2 = computePositions().find(x => x.code === '600001');
    const sellEv = h2.timeline.filter(e => e.realizedOp != null).pop();
    expect(sellEv.realizedOp).toBeCloseTo(300 * (6.50 - 6.00), 6);
  });

  it('基线后全部卖出：qty 归零、盈亏落地；纯流水 computeHoldings 不受基线影响', () => {
    S.positions = [baseRow('600001', '测试甲', 'sh', 2000, 5.10, '2026-11-10')];
    S.trades = [
      tr('buy', '600001', 5.00, 2000, '2026-11-01T10:00:00'),   // 基线前流水
      tr('sell', '600001', 5.20, 2000, '2026-11-11T14:00:00'),  // 基线后清仓
    ];
    const p = computePositions().find(x => x.code === '600001');
    expect(p.qty).toBe(0);
    expect(p.realized).toBeCloseTo(2000 * (5.20 - 5.10), 6);    // vs 基线成本
    const f = computeHoldings().find(x => x.code === '600001'); // 纯流水口径不变
    expect(f.qty).toBe(0);
    expect(f.realized).toBeCloseTo(2000 * (5.20 - 5.00), 6);
  });

  it('只有基线、零流水的股票也出现在持仓里（名称/市场来自基线）', () => {
    S.positions = [baseRow('688111', '新股', 'sh', 200, 88.88, '2026-11-11')];
    S.trades = [];
    const h = computePositions().find(x => x.code === '688111');
    expect(h).toBeTruthy();
    expect(h.name).toBe('新股');
    expect(h.qty).toBe(200);
  });
});

/* ============================================================
   v3.23.2 positions 表：单股重放 / 行映射 / 差异比较
   ============================================================ */
import { positionRowOf, positionNeedsUpdate } from '../src/core/holdings.js';

describe('positions 表同步（v3.23.2 / v3.23.3 基线快照）', () => {
  beforeEach(() => { S.settings = {}; S.positions = []; S.positionsOk = true; });

  it('computePositions(code) 单股重放 = 全量结果里过滤出该股', () => {
    S.trades = [
      tr('buy', '600001', 10.00, 1000, '2026-11-01T10:00:00'),
      tr('buy', '000063', 28.00, 1000, '2026-11-02T10:00:00'),
      tr('sell', '600001', 10.50, 300, '2026-11-03T10:00:00')
    ];
    const single = computePositions('600001');
    expect(single.length).toBe(1);
    const full = computePositions().find(x => x.code === '600001');
    expect(single[0].qty).toBe(full.qty);
    expect(single[0].costValue).toBeCloseTo(full.costValue, 8);
    expect(single[0].realized).toBeCloseTo(full.realized, 8);
  });

  it('positionRowOf：持仓股 cost_price=摊薄成本（8 位精度完整），清仓股=最后加权成本', () => {
    S.trades = [tr('buy', '600001', 5.710123456, 1000, '2026-11-01T10:00:00')];
    let h = computePositions('600001')[0];
    let row = positionRowOf(h);
    expect(row.qty).toBe(1000);
    expect(row.cost_price).toBeCloseTo(5.710123456, 10);   // 不截断
    expect(row.is_base).toBe(0);
    // 清仓后
    S.trades.push(tr('sell', '600001', 6.00, 1000, '2026-11-02T10:00:00'));
    h = computePositions('600001')[0];
    row = positionRowOf(h);
    expect(row.qty).toBe(0);
    expect(row.cost_price).toBeCloseTo(5.710123456, 10);   // 最后加权成本保留
    expect(row.realized).toBeCloseTo(1000 * (6.00 - 5.710123456), 6);
  });

  it('positionNeedsUpdate：数量/成本/基线变化检出，容差内浮点忽略，id/时间戳不参与', () => {
    const rec = { stock_code: '600001', stock_name: '甲', market: 'sh', qty: 1000, cost_price: 5.71, cost_value: 5710, diluted_cost: 5710, realized: 0, realized_op: 0, is_base: 0, base_date: null, base_qty: null, base_cost: null };
    const row = { id: 7, owner_id: 'admin', updated_at: 'x', ...rec };
    expect(positionNeedsUpdate(row, rec)).toBe(false);          // 完全一致
    expect(positionNeedsUpdate({ ...row, qty: 999 }, rec)).toBe(true);
    expect(positionNeedsUpdate({ ...row, cost_price: 5.71 + 1e-6 }, rec)).toBe(true);
    expect(positionNeedsUpdate({ ...row, cost_price: 5.71 + 1e-9 }, rec)).toBe(false);  // 容差内
    expect(positionNeedsUpdate({ ...row, is_base: 1, base_date: '2026-11-10' }, rec)).toBe(true);
    expect(positionNeedsUpdate({ ...row, stock_name: '乙' }, rec)).toBe(true);
    expect(positionNeedsUpdate({ ...row, updated_at: 'y' }, rec)).toBe(false);
    // v3.23.3 基线快照列参与比较：改 base_qty/base_cost 必须检出
    expect(positionNeedsUpdate({ ...row, base_qty: 2000 }, rec)).toBe(true);
    expect(positionNeedsUpdate({ ...row, base_cost: 5.72 }, rec)).toBe(true);
  });

  it('基线行回环稳定：computePositions → positionRowOf 与表内行一致，不产生无谓 UPDATE', () => {
    S.positions = [baseRow('000063', '中兴通讯', 'sz', 13500, 48.04371926, '2026-01-01')];
    S.trades = [];
    const h = computePositions('000063')[0];
    const rec = positionRowOf(h);
    expect(rec.is_base).toBe(1);
    expect(rec.base_qty).toBe(13500);
    expect(rec.base_cost).toBeCloseTo(48.04371926, 10);
    expect(rec.cost_price).toBeCloseTo(48.04371926, 10);   // 基线点：摊薄成本 = 基线成本
    expect(positionNeedsUpdate(baseRow('000063', '中兴通讯', 'sz', 13500, 48.04371926, '2026-01-01'), rec)).toBe(false);
    // 基线后加一笔买入：基线快照不变、当前值变化 → 检出需要 UPDATE
    S.trades = [tr('buy', '000063', 50.00, 100, '2026-02-01T10:00:00')];
    const h2 = computePositions('000063')[0];
    const rec2 = positionRowOf(h2);
    expect(rec2.base_qty).toBe(13500);                     // 快照不被流水污染
    expect(rec2.qty).toBe(13600);
    expect(positionNeedsUpdate(baseRow('000063', '中兴通讯', 'sz', 13500, 48.04371926, '2026-01-01'), rec2)).toBe(true);
  });
});

/* ============================================================
   v3.23.7 摊薄成本「永续账本」模型：清仓不清零，再买继续滚
   （复现 2026-12-10 上海艾录 / 泰晶科技 两笔真实数据）
   ============================================================ */
describe('清仓再买：摊薄成本终身累计（账本口径）', () => {
  it('盈利清仓后同日再买：盈亏滚入，成本低于新买价（上海艾录 301062）', () => {
    S.trades = [
      tr('buy', '301062', 6.86, 1000, '2026-12-09T15:03:00', { fee: { total: 5 }, net_amount: 6865 }),
      tr('sell', '301062', 7.05, 1000, '2026-12-10T13:39:00', { fee: { total: 8.53 }, net_amount: 7041.47 }),
      tr('buy', '301062', 7.28, 400, '2026-12-10T13:51:00', { fee: { total: 5 }, net_amount: 2917 }),
    ];
    const h = computeHoldings().find(x => x.code === '301062');
    expect(h.qty).toBe(400);
    // 账本：6865 − 7041.47 + 2917 = 2740.53 → 成本 6.8513（盈利 176.47 滚入，低于买价 7.28）
    expect(h.dilutedValue).toBeCloseTo(2740.53, 6);
    expect(h.dilutedValue / h.qty).toBeCloseTo(6.851325, 5);
    // 加权成本（新一轮统计基准）仍从新买价起算
    expect(h.costValue / h.qty).toBeCloseTo(7.2925, 6);
    expect(h.realized).toBeCloseTo(176.47, 6);
  });

  it('亏损清仓后同日再买：亏损滚入，成本高于新买价；多轮清仓贯穿累计（泰晶科技 603738）', () => {
    S.trades = [
      tr('buy', '603738', 20.78, 500, '2026-11-20T13:33:00', { fee: { total: 5 }, net_amount: 10395 }),
      tr('sell', '603738', 20.40, 500, '2026-11-23T14:40:00', { fee: { total: 10.1 }, net_amount: 10189.9 }),
      tr('buy', '603738', 23.32, 1000, '2026-12-01T10:19:00', { fee: { total: 5 }, net_amount: 23325 }),
      tr('sell', '603738', 23.41, 1000, '2026-12-02T10:26:00', { fee: { total: 16.71 }, net_amount: 23393.29 }),
      tr('buy', '603738', 23.95, 700, '2026-12-03T10:17:00', { fee: { total: 5 }, net_amount: 16770 }),
      tr('buy', '603738', 24.55, 200, '2026-12-04T14:08:00', { fee: { total: 5 }, net_amount: 4915 }),
      // 12-10 15:01 先卖 900 清仓、再买 1000（时间戳相同，按录入顺序先卖后买）
      tr('sell', '603738', 22.53, 900, '2026-12-10T15:01:00', { fee: { total: 15.14 }, net_amount: 20261.86 }),
      tr('buy', '603738', 22.53, 1000, '2026-12-10T15:01:00', { fee: { total: 5 }, net_amount: 22535 }),
    ];
    const h = computeHoldings().find(x => x.code === '603738');
    expect(h.qty).toBe(1000);
    // 三轮盈亏（−205.1 +68.29 −1423.14 = −1559.95）全部滚入 → 成本 24.095 > 买价 22.535
    expect(h.dilutedValue).toBeCloseTo(24094.95, 4);
    expect(h.dilutedValue / h.qty).toBeCloseTo(24.09495, 5);
    expect(h.realized).toBeCloseTo(-1559.95, 4);
    // 加权成本 = 当前一轮（1000 股新买）的基准
    expect(h.costValue / h.qty).toBeCloseTo(22.535, 6);
  });

  it('清仓股账本余额为负（= −累计已实现盈亏），再买后从负数继续滚', () => {
    S.trades = [
      tr('buy', '600001', 10.00, 1000, '2026-11-01T10:00:00'),
      tr('sell', '600001', 12.00, 1000, '2026-11-02T10:00:00'),  // 清仓，盈利 +2000
      tr('buy', '600001', 11.00, 500, '2026-11-03T10:00:00'),    // 再买
    ];
    const h = computeHoldings().find(x => x.code === '600001');
    expect(h.qty).toBe(500);
    expect(h.dilutedValue).toBeCloseTo(10000 - 12000 + 5500, 6);  // 3500
    expect(h.dilutedValue / h.qty).toBeCloseTo(7.00, 6);          // 买价 11 − 每股盈利 4
  });

  it('基线 + 清仓再买：基线成本起算，之后的盈亏继续滚入', () => {
    S.positions = [baseRow('600002', '测试乙', 'sh', 1000, 5.10, '2026-11-10')];
    S.trades = [
      tr('sell', '600002', 5.20, 1000, '2026-11-11T14:00:00'),   // 清仓，盈利 +100
      tr('buy', '600002', 5.00, 500, '2026-11-12T10:00:00'),     // 再买
    ];
    const h = computePositions().find(x => x.code === '600002');
    expect(h.qty).toBe(500);
    // 账本：5100 − 5200 + 2500 = 2400 → 成本 4.80（盈利滚入）
    expect(h.dilutedValue).toBeCloseTo(2400, 6);
    expect(h.dilutedValue / h.qty).toBeCloseTo(4.80, 6);
  });
});
