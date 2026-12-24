# 香港最快搭車網頁 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 手機網頁：由目前位置去目的地，用即時到站時間搵出最早到嘅搭車方案。

**Architecture:** `scripts/` 將公開數據整理成一個 `public/data/network.json`。瀏覽器嘅 Web Worker 用 RAPTOR 產生候選方案（第一程當「即刻有車」，所以係到達時間下限），主線程再攞即時到站時間重新計時同排序。冇伺服器。

**Tech Stack:** TypeScript、Vite、Preact、Vitest、Playwright（已預裝）、Node 22 直接行 `.ts`。

**Spec:** `docs/superpowers/specs/2026-12-22-hk-transit-planner-design.md`

## Global Constraints
- 介面全部繁體中文（香港用語）。
- 最早到目的地排第一；最快上車嘅方案標示「最快上車」。
- 顯示 3 至 5 個方案（揀到幾多顯示幾多，上限 5）；最多轉車 2 次。
- 每 30 秒更新；頁面隱藏時停，返嚟即刻更新。
- 即時／班次表／未確認三種時間要睇得出分別；估算永遠唔可以標成即時。
- 唔儲存位置；唔傳去自己伺服器。
- 時間一律用香港時間（UTC+8）計，唔理手機時區。
- 到站請求用 `cache: 'no-store'`（九巴回應帶 `max-age=300`，唔咁做會見到 5 分鐘前嘅時間）。
- 冇紅色小巴、過境巴士（XB）。

## Review Focus
1. 凌晨 00:00–02:00：要計到前一個服務日嘅尾班車 → Task 2 測試。
2. 公眾假期行星期日班次 → Task 2 測試。
3. 其中一個營辦商接口壞咗、回錯格式或者無限等 → 其他照出，嗰程標「班次表」→ Task 4 測試。
4. 起點就喺目的地旁邊 → 出步行方案，唔會叫人搭車兜圈 → Task 3 測試。
5. 唔俾定位或者人唔喺香港 → 可以手動輸入起點 → Task 6 測試。

## 檔案
| 檔案 | 責任 |
|---|---|
| `scripts/lib/gtfs.ts`、`scripts/lib/buildNetwork.ts`、`scripts/build-data.ts` | 讀 GTFS；純轉換；下載＋寫檔 |
| `src/core/types.ts` | 共用型別 |
| `src/core/geo.ts` | 距離、步行時間、HK80 座標轉換、附近車站 |
| `src/core/timetable.ts` | 香港時間、服務日、下一班車 |
| `src/core/raptor.ts`、`src/core/candidates.ts` | 路線搜尋；多個候選方案 |
| `src/core/retime.ts` | 用到站時間重新計時、排序、標示 |
| `src/eta/parsers.ts`、`src/eta/client.ts` | 每個營辦商嘅解析；請求、去重、逾時 |
| `src/search/places.ts` | 車站＋政府地方搜尋 |
| `src/worker.ts`、`src/planner.ts` | Worker；串起搜尋→到站→重新計時 |
| `src/ui/*` | 畫面 |

## 共用型別（`src/core/types.ts`，Task 1 建立）
```ts
export type Op = 'kmb'|'ctb'|'gmb'|'nlb'|'mtrbus'|'lrt'|'mtr'|'tram'|'peak'|'ferry'|'resbus';
export interface Stop { id: string; lat: number; lng: number; name: string }
/** [serviceId, startSec, endSec, headwaySec]；headway 0 = 單一班次；serviceId '*' = 每日 */
export type Freq = [string, number, number, number];
export interface Pattern {
  op: Op; route: string; dest: string; stops: number[]; off: number[]; // off[i] = 由起點站到第 i 站嘅秒數
  freq: Freq[] | null;            // null = 冇班次資料，只可以做有即時到站嘅第一程
  bound?: string; svc?: string; gid?: string; nid?: string;
  joint?: { op: 'kmb'|'ctb'; bound: string; stops: string[] };
}
export interface Network { builtAt: string; holidays: string[]; services: Record<string,string>; stops: Stop[]; patterns: Pattern[] }
export interface LatLng { lat: number; lng: number }
export interface Leg { pattern: number; from: number; to: number; walkBefore: number } // from/to = pattern.stops 嘅 index
export interface Candidate { legs: Leg[]; walkAfter: number }   // legs 空 = 全程步行
```

---

### Task 1: 專案骨架＋路線數據
**Files:** Create `package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`src/core/types.ts`、`src/core/geo.ts`、`scripts/**`；Test `tests/geo.test.ts`、`tests/buildNetwork.test.ts`

**Interfaces — Produces:**
`distance(a: LatLng, b: LatLng): number`（米）、`walkSeconds(m: number): number`（×1.3 ÷ 1.2 m/s）、`hk80ToWgs84(e: number, n: number): LatLng`、`buildNetwork(src: {hkbus, times, gtfs}): Network`、`parseCsv(text): Record<string,string>[]`

- [ ] 測試：`hk80ToWgs84(836808, 815492)` 同時代廣場 (22.2783, 114.1822) 相差 < 60 米；原點 `(836694.05, 819069.80)` 相差 (22.312133, 114.178556)+基準偏移 < 5 米。
- [ ] 測試 `buildNetwork`（細規模手寫輸入）：站間有實測時間用實測；冇就用距離÷車速（bus 15、gmb 20、lrt 18、mtr 35、ferry 25、tram 9 km/h）；實測時速超出 1–110 km/h 當冇；`"2330":["0000","600"]` 結束變 86400；`"2620": null` 變單一班次；聯營線出 `joint`；`co` 首個營辦商冇站時用有站嗰個；冇 freq 嘅巴士 `freq:null`；港鐵／輕鐵用預設班次 `['*', 05:50, 24:50, headway]`；忽略 hkbus 入面嘅渡輪（改用 GTFS）。
- [ ] 測試 GTFS：`4001-1-287-0542` 解到方向 1、服務 287；中途站空白時間按距離分配；只取 TRAM、PTRAM、FERRY、DB、PI。
- [ ] 實作；`npm run data` 行真數據。預期：patterns > 3,500、全部營辦商 > 0、檔案 gzip 後 < 1.5 MB。
- [ ] `npm test` 全過；commit。

### Task 2: 班次
**Files:** Create `src/core/timetable.ts`；Test `tests/timetable.test.ts`

**Interfaces — Produces:**
`class Timetable { constructor(net: Network, now: number); board(p: number, stopIdx: number, t: number, optimistic: boolean): number | null; headway(p: number, stopIdx: number, t: number): number | null }`，時間全部係 epoch 秒；`hkDayStart(t: number): number`

- [ ] 測試：平日 10:00、班距 600 → `board` 非樂觀 = t+300、樂觀 = t；班距 ≥1200 用準確班次（start + k×headway）；窗口未開始 → 首班；第 i 站要加 `off[i]`；最後一班之後 → null。
- [ ] 測試：01:30 搵到前一日 `2620`（02:20）班次；23:50 搵到翌日 00:15 班次。
- [ ] 測試：2026-12-25（星期五，假期）用星期日班次。
- [ ] 測試：`TZ=America/New_York` 下結果一樣。
- [ ] `freq:null`：樂觀 → t；非樂觀 → null。實作；測試過；commit。

### Task 3: 路線搜尋
**Files:** Create `src/core/raptor.ts`、`src/core/candidates.ts`；Test `tests/raptor.test.ts`、`tests/candidates.test.ts`

**Interfaces — Consumes:** `Timetable`、`distance`、`walkSeconds`。**Produces:**
`class Router { constructor(net: Network); search(o: LatLng, d: LatLng, now: number, banned: Set<string>): Candidate[]; candidates(o: LatLng, d: LatLng, now: number): Candidate[] }`、`routeKey(p: Pattern): string`（`op:route:dest`）、`BOARD_SLACK`、`EXIT_SLACK`（港鐵 120／60 秒，其他 45／0）

規則：最多 3 程；步行去車站 900 米（港鐵 1,500 米，搵唔到就放寬到 2,500 米）；轉車步行 400 米；第一程樂觀、之後用預期等車。`candidates`：每次搜尋之後禁用已用過嘅第一程路線再搜，直到冇新方案、比最早下限遲 45 分鐘以上、12 次、或者 24 個。步行 ≤ 40 分鐘加步行方案。

- [ ] 測試（細網絡）：直達；轉一次更快就轉；3 程可以、4 程唔會出；禁用路線唔出現；循環線同一站出現兩次都揀啱落車位；同站港鐵轉線計 180 秒；`freq:null` 只會做第一程。
- [ ] 測試：起點終點相距 50 米 → 第一個係步行，而且冇任何車程方案比佢遲超過步行時間仍排前。
- [ ] 真數據測試（有 network.json 先行）：尖沙咀→中環平日 10:00 包含荃灣綫；每次 `candidates` < 3 秒。
- [ ] 實作；測試過；commit。

### Task 4: 即時到站
**Files:** Create `src/eta/parsers.ts`、`src/eta/client.ts`；Test `tests/eta.test.ts`、`tests/fixtures/*.json`（真實回應）

**Interfaces — Produces:**
`interface EtaResult { ok: boolean; times: number[] }`（epoch 秒、已排序）；`parseKmb|parseCtb|parseGmb|parseNlb|parseMtrBus|parseLrt|parseMtr(json, ctx): number[]`；`class EtaClient { constructor(net, fetchFn?, timeoutMs = 6000); get(patternIdx, from, to): Promise<EtaResult> }`；`hasLive(op: Op): boolean`

- [ ] 測試：每個解析器用真實回應；`eta: null` 略過；九巴只取同方向、同站序；港鐵只取終點喺落車站或之後嘅車；輕鐵 `"6 分鐘"`、`"即將抵達"`、`"-"`；港鐵巴士 `108000` 用開車時間；聯營線合併兩邊。
- [ ] 測試：HTTP 500、壞 JSON、6 秒冇回應 → `{ok:false,times:[]}`，唔會 throw；成功但冇車 → `{ok:true,times:[]}`；同一網址同時要兩次只請求一次；最多 8 個同時請求；全部用 `cache:'no-store'`。
- [ ] 實作；測試過；commit。

### Task 5: 重新計時＋排序
**Files:** Create `src/core/retime.ts`、`src/planner.ts`、`src/worker.ts`；Test `tests/retime.test.ts`、`tests/planner.test.ts`

**Interfaces — Produces:**
```ts
type Source = 'live'|'schedule'|'unconfirmed';
interface TimedLeg extends Leg { readyAt: number; boardAt: number; alightAt: number; source: Source; upcoming: number[] }
interface Option { key: string; legs: TimedLeg[]; walkAfter: number; departAt: number; arriveAt: number; confirmed: boolean; fastestBoard: boolean }
retime(c: Candidate, net: Network, tt: Timetable, now: number, eta: (leg: Leg) => EtaResult | undefined): Option | null
rank(options: Option[], now: number): Option[]
fasterThan(key: string, options: Option[]): { option: Option; seconds: number } | null  // 快 ≥120 秒先出
class Planner { plan(o: LatLng, d: LatLng, now: number): Promise<Option[]> }
```
- [ ] 測試：揀第一班趕得切嘅車（趕唔切嗰班唔揀）；全部趕唔切 → 尾班＋班距，標 `schedule`；接口失敗 → `schedule`；成功但冇車 → 港鐵／輕鐵剔走，其他 `unconfirmed`；第二程有即時就用即時。
- [ ] 測試：2 分鐘後上車／45 分鐘全程 對 9 分鐘後上車／35 分鐘全程 → 後者排第一，前者 `fastestBoard`；`unconfirmed` 排喺確認咗嘅後面；同 `key` 只留最早到；最多 5 個；最快上車而全程 ≤ 1.5 倍嗰個一定喺名單。
- [ ] 實作；測試過；commit。

### Task 6: 畫面
**Files:** Create `src/search/places.ts`、`src/ui/{App,SearchBox,OptionCard,Detail,format}.tsx|ts`、`src/ui/styles.css`、`src/main.tsx`、`public/{manifest.webmanifest,sw.js,icon*.png}`；Test `tests/places.test.ts`、`e2e/app.test.ts`

**Interfaces — Consumes:** `Planner`、`fasterThan`。**Produces:** `searchPlaces(q: string, net: Network, fetchFn?): Promise<{ places: Place[]; remoteOk: boolean }>`、`interface Place extends LatLng { name: string; detail: string; kind: 'station'|'place' }`

- [ ] 測試 `searchPlaces`：港鐵站排最前；濾走「自動心臟除顫器」；403 當冇結果；斷網 → 仍有車站、`remoteOk:false`；同名車站合併。
- [ ] 實作畫面（先用 ui-ux-pro-max skill）。
- [ ] E2E（iPhone 尺寸、假定位、攔截到站接口）：定位→搜尋→3 個以上方案，第一個最早到；入詳情見到上落車站同之後班次；30 秒後更新；有更快選擇出提示；拒絕定位同人喺外地 → 可以手動輸入起點；斷網 → 有清楚訊息。
- [ ] 截圖檢查淺色、深色、320px 闊；commit。

### Task 7: 真數據驗收＋上線準備
**Files:** Create `README.md`、`.github/workflows/deploy.yml`、`scripts/try.ts`

- [ ] `npm run try -- 22.2977,114.1722 22.2822,114.1577` 用真接口印出方案；試 5 條唔同路程（港島、九龍、新界、離島、機場），人手核對合理。
- [ ] 部署流程：每日 05:30（香港時間）重建數據，發佈到 GitHub Pages；數據異常（patterns < 3,000 或者任何營辦商係 0）就唔發佈。
- [ ] README：點樣行、數據來源、限制。
- [ ] 全部測試＋build；整體 code review；commit。
