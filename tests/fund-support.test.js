/* v3.23.9 ETF/基金支持：市场推断 + 基金代码判定（vitest） */
import { describe, it, expect } from 'vitest';
import { inferMarket, isFundCode, fmtPx } from '../src/shared/utils.js';

describe('inferMarket 基金代码段', () => {
  it('沪市基金 5 开头 → sh（此前 510300 误判 sz，快照/行情全拉不到）', () => {
    expect(inferMarket('510300')).toBe('sh');   // 沪深300ETF
    expect(inferMarket('588000')).toBe('sh');   // 科创50ETF
    expect(inferMarket('511990')).toBe('sh');   // 货币ETF
    expect(inferMarket('501018')).toBe('sh');   // LOF
    expect(inferMarket('561990')).toBe('sh');
  });
  it('深市基金 15/16 开头 → sz', () => {
    expect(inferMarket('159919')).toBe('sz');
    expect(inferMarket('161725')).toBe('sz');   // LOF
  });
  it('股票代码段不受影响（回归保护）', () => {
    expect(inferMarket('600519')).toBe('sh');
    expect(inferMarket('688981')).toBe('sh');
    expect(inferMarket('000001')).toBe('sz');
    expect(inferMarket('300750')).toBe('sz');
    expect(inferMarket('430047')).toBe('bj');
    expect(inferMarket('920002')).toBe('bj');
  });
});

describe('isFundCode 基金判定', () => {
  it('基金代码命中，股票不命中', () => {
    for (const c of ['510300', '159919', '588000', '501018', '161725', '511990']) expect(isFundCode(c)).toBe(true);
    for (const c of ['600519', '000001', '300750', '688981', '430047', '920002', '830799', '002594']) expect(isFundCode(c)).toBe(false);
    expect(isFundCode('')).toBe(false);
    expect(isFundCode(null)).toBe(false);
  });
});

describe('fmtPx 价格显示按品种自适应（v3.23.10）', () => {
  it('基金 3 位小数（tick 0.001），股票 2 位', () => {
    expect(fmtPx(2.135, '513100')).toBe('2.135');   // 纳斯达克ETF
    expect(fmtPx(2.1, '513100')).toBe('2.100');     // 尾零保留，列对齐
    expect(fmtPx(1.204, '159919')).toBe('1.204');
    expect(fmtPx(44.81, '600519')).toBe('44.81');   // 股票维持 2 位
    expect(fmtPx(10, '300750')).toBe('10.00');
  });
  it('code 缺省/空值退化：null → —，无 code 按 2 位', () => {
    expect(fmtPx(null, '513100')).toBe('—');
    expect(fmtPx(2.135)).toBe('2.14');              // 无 code 不知品种，四舍五入 2 位（旧行为）
    expect(fmtPx(2.135, '')).toBe('2.14');
  });
});

/* secidOf（diagnose.js）：5 开头已在其 `/^(6|5|9)/ → 1.代码` 既有分支里，
   ETF 的东财 secid 天然兼容（1.510300），此处不再单测 —— import 链会拉起整个 DOM 依赖。 */
