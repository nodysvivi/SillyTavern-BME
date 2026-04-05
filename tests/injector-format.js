import assert from "node:assert/strict";
import { formatInjection } from "../injector.js";
import { DEFAULT_NODE_SCHEMA } from "../schema.js";

const coreEvent = {
  id: "event-1",
  type: "event",
  scope: {
    layer: "objective",
    regionPrimary: "Tháp đồng hồ",
  },
  fields: {
    summary: "Eileen phát hiện ra lối vào tầng hầm ở tháp đồng hồ",
    participants: "Eileen",
    status: "resolved",
  },
};

const recalledCharacter = {
  id: "char-1",
  type: "pov_memory",
  scope: {
    layer: "pov",
    ownerType: "character",
    ownerId: "Eileen",
    ownerName: "Eileen",
    regionPrimary: "Tháp đồng hồ",
  },
  fields: {
    summary: "Eileen cảm thấy lối vào tầng hầm chứng tỏ có người hoạt động lâu dài trong tháp đồng hồ",
    belief: "Nơi này giấu manh mối của vụ án mất tích",
    emotion: "Cảnh giác",
    attitude: "Phải lập tức xuống dưới kiểm tra",
  },
};

const recalledReflection = {
  id: "user-pov-1",
  type: "pov_memory",
  scope: {
    layer: "pov",
    ownerType: "user",
    ownerId: "Người chơi",
    ownerName: "Người chơi",
  },
  fields: {
    summary: "Người chơi đã gắn chặt tháp đồng hồ với vụ án mất tích lại với nhau",
    belief: "Tầng hầm tháp đồng hồ chắc chắn có bí mật sâu xa hơn",
    emotion: "Căng thẳng",
    attitude: "Hy vọng Eileen sẽ tiến lên một cách cẩn thận",
  },
};

const text = formatInjection(
  {
    coreNodes: [coreEvent],
    recallNodes: [recalledCharacter, recalledReflection],
    scopeBuckets: {
      characterPov: [recalledCharacter],
      userPov: [recalledReflection],
      objectiveCurrentRegion: [coreEvent],
      objectiveGlobal: [],
    },
  },
  DEFAULT_NODE_SCHEMA,
);

assert.match(text, /\[Memory - Character POV\]/);
assert.match(text, /\[Memory - User POV \/ Not Character Facts\]/);
assert.match(text, /Không đồng nghĩa với sự thật mà nhân vật đã biết/);
assert.match(text, /\[Memory - Objective \/ Current Region\]/);
assert.match(text, /pov_memory_table:/);
assert.match(text, /event_table:/);

console.log("injector-format tests passed");
