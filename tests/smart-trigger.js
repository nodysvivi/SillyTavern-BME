import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

async function loadSmartTriggerDecision() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const indexPath = path.resolve(__dirname, "../index.js");
  const source = await fs.readFile(indexPath, "utf8");
  const keywordMatch = source.match(
    /const DEFAULT_TRIGGER_KEYWORDS = \[[\s\S]*?\];/m,
  );
  const fnMatch = source.match(
    /export function getSmartTriggerDecision\(chat, lastProcessed, settings\) \{[\s\S]*?^\}/m,
  );

  if (!keywordMatch || !fnMatch) {
    throw new Error("Không thể từ index.js Trích xuất smart trigger Thực hiện");
  }

  const context = vm.createContext({});
  const script = new vm.Script(`
${keywordMatch[0]}
${fnMatch[0].replace("export function", "function")}
this.getSmartTriggerDecision = getSmartTriggerDecision;
`);
  script.runInContext(context);
  return context.getSmartTriggerDecision;
}

const getSmartTriggerDecision = await loadSmartTriggerDecision();

const noTrigger = getSmartTriggerDecision(
  [
    { is_user: true, mes: "Hôm nay thời tiết rất đẹp." },
    { is_user: false, mes: "Đúng vậy, chúng ta tiếp tục lên đường thôi." },
  ],
  -1,
  { triggerPatterns: "", smartTriggerThreshold: 3 },
);
assert.equal(noTrigger.triggered, false);

const keywordTrigger = getSmartTriggerDecision(
  [
    { is_user: true, mes: "Chúng tôi đột nhiên phát hiện dưới tầng hầm lâu đài có bí mật." },
    { is_user: false, mes: "Thì ra những người mất tích đều bị nhốt ở đây!" },
  ],
  -1,
  { triggerPatterns: "", smartTriggerThreshold: 2 },
);
assert.equal(keywordTrigger.triggered, true);
assert.ok(keywordTrigger.score >= 2);

const customTrigger = getSmartTriggerDecision(
  [
    { is_user: true, mes: "Cô ấy khẽ nói ra sự thật." },
    { is_user: false, mes: "Tất cả mọi người đều im lặng." },
  ],
  -1,
  { triggerPatterns: "Sự thật|Phản bội", smartTriggerThreshold: 2 },
);
assert.equal(customTrigger.triggered, true);
assert.ok(customTrigger.reasons.some((r) => r.includes("Kích hoạt tùy chỉnh")));

const ignoresProcessedMessages = getSmartTriggerDecision(
  [
    { is_user: true, mes: "Trước đó đột nhiên xuất hiện bí mật." },
    { is_user: false, mes: "Điều này đã được xử lý." },
    { is_user: true, mes: "Bây giờ chỉ là bình tĩnh bước đi." },
    { is_user: false, mes: "Không có bất thường mới." },
  ],
  1,
  { triggerPatterns: "", smartTriggerThreshold: 2 },
);
assert.equal(ignoresProcessedMessages.triggered, false);
assert.equal(ignoresProcessedMessages.score, 0);

const ignoresBlankAndInvalidRegex = getSmartTriggerDecision(
  [
    { is_system: true, mes: "Tin nhắn hệ thống" },
    { is_user: true, mes: "   " },
    { is_user: false, mes: "Alpha Trong thành đã xảy ra chuyện gì?!" },
  ],
  -1,
  { triggerPatterns: "([\n Sự thật", smartTriggerThreshold: 2 },
);
assert.equal(ignoresBlankAndInvalidRegex.triggered, true);
assert.ok(ignoresBlankAndInvalidRegex.reasons.includes("Cảm xúc/Biến động xung đột"));

console.log("smart-trigger tests passed");
