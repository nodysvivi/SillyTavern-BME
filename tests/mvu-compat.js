import assert from "node:assert/strict";

const {
  isLikelyMvuWorldInfoContent,
  isMvuTaggedWorldInfoNameOrComment,
  sanitizeMvuContent,
} = await import("../mvu-compat.js");

assert.equal(
  isMvuTaggedWorldInfoNameOrComment("[mvu_update] Trạng thái", ""),
  true,
);
assert.equal(
  isMvuTaggedWorldInfoNameOrComment("Mục thông thường", "[initvar]"),
  true,
);
assert.equal(
  isLikelyMvuWorldInfoContent(
    "Quy tắc cập nhật biến:\ntype: state\n Thời gian hiện tại: 12:00",
  ),
  true,
);
assert.equal(
  isLikelyMvuWorldInfoContent(
    '{"stat_data":{"Địa điểm":"Trường học"},"display_data":{"Địa điểm":"Phòng học"}}',
  ),
  true,
);
assert.equal(isLikelyMvuWorldInfoContent("Thiết lập thế giới bình thường"), false);

const aggressive = sanitizeMvuContent(
  "Nội dung chính\n<updatevariable>hp=1</updatevariable>\n<status_current_variable>secret</status_current_variable>",
  {
    mode: "aggressive",
  },
);
assert.equal(aggressive.text, "");
assert.equal(aggressive.dropped, true);
assert.deepEqual(
  aggressive.reasons.sort(),
  ["artifact_stripped", "likely_mvu_content"].sort(),
);

const finalSafe = sanitizeMvuContent(
  "Văn bản mô tả\n<updatevariable>hp=1</updatevariable>\n Đuôi",
  {
    mode: "final-safe",
  },
);
assert.equal(finalSafe.dropped, false);
assert.equal(finalSafe.text, "Văn bản mô tả\n Đuôi");
assert.deepEqual(finalSafe.reasons, ["artifact_stripped"]);

const macroSafe = sanitizeMvuContent(
  "Địa điểm={{get_message_variable::stat_data['Địa điểm']}}\n<%- SafeGetValue(msg_data['Địa điểm']) %>",
  {
    mode: "final-safe",
  },
);
assert.equal(macroSafe.dropped, false);
assert.equal(macroSafe.text, "Địa điểm=");
assert.deepEqual(macroSafe.reasons, ["artifact_stripped"]);

const blocked = sanitizeMvuContent("Tiền tố\n Mục bị chặn\n Hậu tố", {
  mode: "final-safe",
  blockedContents: ["Mục bị chặn"],
});
assert.equal(blocked.text, "Tiền tố\n\n Hậu tố");
assert.equal(blocked.blockedHitCount, 1);
assert.deepEqual(blocked.reasons, ["blocked_content_removed"]);

console.log("mvu-compat tests passed");
