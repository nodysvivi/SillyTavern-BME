import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const extensionsShimSource = [
  "export const extension_settings = {};",
  "export function getContext(...args) {",
  "  return globalThis.SillyTavern?.getContext?.(...args) || null;",
  "}",
].join("\n");
const extensionsShimUrl = `data:text/javascript,${encodeURIComponent(
  extensionsShimSource,
)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "../../../extensions.js" ||
      specifier === "../../../../extensions.js"
    ) {
      return {
        shortCircuit: true,
        url: extensionsShimUrl,
      };
    }
    return nextResolve(specifier, context);
  },
});

const originalSillyTavern = globalThis.SillyTavern;
const originalGetCharWorldbookNames = globalThis.getCharWorldbookNames;
const originalGetWorldbook = globalThis.getWorldbook;
const originalGetLorebookEntries = globalThis.getLorebookEntries;

function createWorldbookEntry({
  uid,
  name,
  comment = name,
  content,
  enabled = true,
  positionType = "before_character_definition",
  role = "system",
  depth = 0,
  order = 10,
  strategyType = "constant",
  keys = [],
  keysSecondary = [],
}) {
  return {
    uid,
    name,
    comment,
    content,
    enabled,
    position: {
      type: positionType,
      role,
      depth,
      order,
    },
    strategy: {
      type: strategyType,
      keys,
      keys_secondary: { logic: "and_any", keys: keysSecondary },
    },
    probability: 100,
    extra: {},
  };
}

function createConstantWorldbookEntry(uid, name, content, comment = name) {
  return createWorldbookEntry({
    uid,
    name,
    comment,
    content,
  });
}

const constantEntry = createWorldbookEntry({
  uid: 1,
  name: "Thiết lập thường trực",
  comment: "Thiết lập thường trực",
  content: "Đây là thiết lập thế giới thường trực.",
  order: 10,
});

const dynEntry = createWorldbookEntry({
  uid: 2,
  name: "EW/Dyn/Manh mối",
  comment: "Mục manh mối",
  content: "Manh mối ẩn:<%= charName %> Đang điều tra.",
  enabled: false,
  strategyType: "selective",
  keys: ["Điều tra"],
  order: 15,
});

const inlineSummaryEntry = createWorldbookEntry({
  uid: 3,
  name: "Thông thường EJS Tổng hợp",
  comment: "EJS Tổng hợp",
  content: 'Tóm tắt kiểm soát:<%= await getwi("EW/Dyn/Manh mối") %>',
  order: 20,
});

const inlineDataSummaryEntry = createWorldbookEntry({
  uid: 12,
  name: "Dữ liệu EJS Tổng hợp",
  comment: "Dữ liệu EJS Tổng hợp",
  content:
    'Tóm tắt dữ liệu:<%= await getwi("Mẫu dữ liệu", { clue: "Chìa khóa xanh lam", mood: "Căng thẳng" }) %>',
  order: 21,
});

const inlineDataTemplateEntry = createWorldbookEntry({
  uid: 13,
  name: "Mẫu dữ liệu",
  comment: "Mẫu dữ liệu",
  content:
    "Manh mối=<%= clue %>；Cảm xúc=<%= mood %>；Nhân vật=<%= char %>；Người dùng=<%= user %>；Ngữ cảnh=<%= recentMessages %>",
  enabled: false,
  order: 22,
});

const extensionLiteralEntry = createWorldbookEntry({
  uid: 4,
  name: "Nội dung chính ngữ nghĩa mở rộng",
  comment: "Nội dung chính ngữ nghĩa mở rộng",
  content: "@@generate\n[GENERATE:Test]\n Ngữ nghĩa mở rộng chỉ là văn bản thông thường.",
  order: 25,
});

const externalInlineEntry = createWorldbookEntry({
  uid: 5,
  name: "Tổng hợp sách bên ngoài",
  comment: "Tổng hợp sách bên ngoài",
  content: 'Bổ sung bên ngoài:<%= await getwi("bonus-book", "Bonus Mục") %>',
  order: 26,
});

const forceControlEntry = createWorldbookEntry({
  uid: 6,
  name: "Thông thường EJS Kiểm soát",
  comment: "EJS Kiểm soát",
  content: '<% await activewi("Bắt buộc after") %>',
  order: 30,
});

const forcedAfterEntry = createWorldbookEntry({
  uid: 7,
  name: "Bắt buộc after",
  comment: "Bắt buộc đặt sau",
  content: "Đây là bị EJS mục đặt sau bắt buộc kích hoạt.",
  positionType: "after_character_definition",
  strategyType: "selective",
  keys: ["Sẽ không bao giờ trúng"],
  order: 40,
});

const atDepthEntry = createWorldbookEntry({
  uid: 8,
  name: "Chèn vào sâu",
  comment: "Chèn vào sâu",
  content: "Đây là một atDepth tin nhắn.",
  positionType: "at_depth_as_system",
  depth: 2,
  order: 5,
});

const mvuTaggedEntry = createWorldbookEntry({
  uid: 9,
  name: "[mvu_update] Đồng bộ trạng thái",
  comment: "MVU tagged",
  content: "Mục này không nên đưa vào kết quả.",
  order: 28,
});

const mvuHeuristicEntry = createWorldbookEntry({
  uid: 10,
  name: "MVU Mục gợi mở",
  comment: "MVU heuristic",
  content: "<status_current_variable>secret=true</status_current_variable>",
  order: 29,
});

const mvuLazyProbeEntry = createWorldbookEntry({
  uid: 11,
  name: "MVU Thăm dò tải chậm",
  comment: "MVU Thăm dò tải chậm",
  content: 'MVU lazy: <%= await getwi("bonus-book", "Bonus MVU") %>',
  order: 27,
});

const bonusEntry = createWorldbookEntry({
  uid: 101,
  name: "Bonus Mục",
  comment: "Bonus Mục",
  content: "Từ bonus-book nội dung bổ sung.",
  order: 10,
});

const bonusMvuEntry = createWorldbookEntry({
  uid: 102,
  name: "Bonus MVU",
  comment: "Bonus MVU",
  content: "Quy tắc cập nhật biến:\ntype: sync\n Thời gian hiện tại: 12:00",
  order: 20,
});

const worldbooksByName = {
  "main-book": [
    constantEntry,
    dynEntry,
    inlineSummaryEntry,
    inlineDataSummaryEntry,
    inlineDataTemplateEntry,
    extensionLiteralEntry,
    externalInlineEntry,
    mvuLazyProbeEntry,
    forceControlEntry,
    forcedAfterEntry,
    atDepthEntry,
    mvuTaggedEntry,
    mvuHeuristicEntry,
  ],
  "bonus-book": [bonusEntry, bonusMvuEntry],
};

try {
  globalThis.SillyTavern = {
    getContext() {
      return {
        name1: "User",
        name2: "Alice",
        chat: [{ is_user: true, mes: "Chúng ta tiếp tục điều tra manh mối đó" }],
        chatMetadata: {},
        extensionSettings: {},
      };
    },
  };
  globalThis.getCharWorldbookNames = () => ({
    primary: "main-book",
    additional: [],
  });
  globalThis.getWorldbook = async (worldbookName) =>
    worldbooksByName[worldbookName] || [];
  globalThis.getLorebookEntries = async (worldbookName) =>
    (worldbooksByName[worldbookName] || []).map((entry) => ({
      uid: entry.uid,
      comment: entry.comment,
    }));

  const { resolveTaskWorldInfo } = await import("../task-worldinfo.js");
  const { buildTaskPrompt } = await import("../prompt-builder.js");

  const emptyTriggerWorldInfo = await resolveTaskWorldInfo({
    chatMessages: [],
    userMessage: "",
    templateContext: {},
  });
  assert.equal(
    emptyTriggerWorldInfo.beforeEntries.some((entry) => entry.name === "Thiết lập thường trực"),
    true,
    "constant world info should still resolve without trigger text",
  );
  assert.equal(
    emptyTriggerWorldInfo.beforeEntries.some((entry) => entry.name === "Dữ liệu EJS Tổng hợp"),
    true,
    "constant EJS entry should still render with empty template context defaults",
  );
  assert.match(emptyTriggerWorldInfo.beforeText, /Tóm tắt dữ liệu: Manh mối=Chìa khóa xanh lam; Cảm xúc=Căng thẳng; Nhân vật=Alice；Người dùng=User；Ngữ cảnh=/);
  assert.equal(
    emptyTriggerWorldInfo.debug.warnings.some((warning) => warning.includes("Kết xuất thất bại")),
    false,
  );

  const worldInfo = await resolveTaskWorldInfo({
    templateContext: {
      recentMessages: "Chúng ta tiếp tục điều tra manh mối đó",
      charName: "Alice",
    },
    userMessage: "Tiếp tục điều tra",
  });

  assert.deepEqual(
    worldInfo.beforeEntries.map((entry) => entry.name),
    [
      "Thiết lập thường trực",
      "EJS Tổng hợp",
      "Dữ liệu EJS Tổng hợp",
      "Nội dung chính ngữ nghĩa mở rộng",
      "Tổng hợp sách bên ngoài",
      "MVU Thăm dò tải chậm",
    ],
  );
  assert.deepEqual(worldInfo.afterEntries.map((entry) => entry.name), ["Bắt buộc đặt sau"]);
  assert.equal(worldInfo.additionalMessages.length, 1);
  assert.equal(worldInfo.additionalMessages[0].content, "Đây là một atDepth tin nhắn.");
  assert.match(worldInfo.beforeText, /Tóm tắt kiểm soát: Manh mối ẩn:Alice Đang điều tra./);
  assert.match(
    worldInfo.beforeText,
    /Tóm tắt dữ liệu: Manh mối=Chìa khóa xanh lam; Cảm xúc=Căng thẳng; Nhân vật=Alice；Người dùng=User；Ngữ cảnh=Chúng ta tiếp tục điều tra manh mối đó/,
  );
  assert.match(worldInfo.beforeText, /Bổ sung bên ngoài: Từ bonus-book nội dung bổ sung./);
  assert.match(worldInfo.beforeText, /MVU lazy:/);
  assert.match(worldInfo.beforeText, /@@generate/);
  assert.match(worldInfo.beforeText, /\[GENERATE:Test\]/);
  assert.doesNotMatch(worldInfo.beforeText, /getwi|<%=?/);
  assert.doesNotMatch(worldInfo.beforeText, /status_current_variable|Quy tắc cập nhật biến|updatevariable/i);
  assert.equal(worldInfo.debug.ejsInlinePullCount, 3);
  assert.equal(worldInfo.debug.ejsForcedActivationCount, 1);
  assert.equal(worldInfo.debug.resolvePassCount >= 2, true);
  assert.deepEqual(worldInfo.debug.forcedActivatedEntries.map((entry) => entry.name), [
    "Bắt buộc đặt sau",
  ]);
  assert.deepEqual(
    worldInfo.debug.inlinePulledEntries.map((entry) => entry.name).sort(),
    ["Bonus Mục", "Mẫu dữ liệu", "Mục manh mối"].sort(),
  );
  assert.deepEqual(worldInfo.debug.lazyLoadedWorldbooks, ["bonus-book"]);
  assert.equal(worldInfo.debug.mvu.filteredEntryCount, 2);
  assert.equal(worldInfo.debug.mvu.lazyFilteredEntryCount, 1);
  assert.equal(worldInfo.debug.mvu.blockedContentsCount, 3);
  assert.deepEqual(
    worldInfo.debug.mvu.filteredEntries.map((entry) => entry.sourceName).sort(),
    ["[mvu_update] Đồng bộ trạng thái", "MVU Mục gợi mở", "Bonus MVU"].sort(),
  );
  assert.equal(
    worldInfo.debug.warnings.some((warning) => warning.includes("Cũ EW Mục đặt tên")),
    true,
  );
  assert.equal(
    worldInfo.debug.recursionWarnings.some((warning) =>
      warning.includes("mvu filtered world info blocked"),
    ),
    true,
  );

  const settings = {
    taskProfiles: {
      recall: {
        activeProfileId: "custom",
        profiles: [
          {
            id: "custom",
            name: "Preset thử nghiệm",
            taskType: "recall",
            builtin: false,
            blocks: [
              {
                id: "b1",
                type: "builtin",
                sourceKey: "worldInfoBefore",
                role: "system",
                enabled: true,
                order: 0,
                injectionMode: "append",
              },
              {
                id: "b2",
                type: "builtin",
                sourceKey: "worldInfoAfter",
                role: "system",
                enabled: true,
                order: 1,
                injectionMode: "append",
              },
              {
                id: "b3",
                type: "custom",
                content: "Nhân vật: {{charName}}",
                role: "user",
                enabled: true,
                order: 2,
                injectionMode: "append",
              },
            ],
          },
        ],
      },
    },
  };

  const promptBuild = await buildTaskPrompt(settings, "recall", {
    taskName: "recall",
    userMessage: "Tiếp tục điều tra",
    recentMessages: "Chúng ta tiếp tục điều tra manh mối đó",
    charName: "Alice",
  });

  assert.match(promptBuild.systemPrompt, /Đây là thiết lập thế giới thường trực/);
  assert.match(promptBuild.systemPrompt, /Tóm tắt kiểm soát: Manh mối ẩn:Alice Đang điều tra/);
  assert.match(
    promptBuild.systemPrompt,
    /Tóm tắt dữ liệu: Manh mối=Chìa khóa xanh lam; Cảm xúc=Căng thẳng; Nhân vật=Alice；Người dùng=User；Ngữ cảnh=Chúng ta tiếp tục điều tra manh mối đó/,
  );
  assert.match(promptBuild.systemPrompt, /Ngữ nghĩa mở rộng chỉ là văn bản thông thường/);
  assert.match(promptBuild.systemPrompt, /Từ bonus-book nội dung bổ sung của/);
  assert.match(promptBuild.systemPrompt, /MVU lazy:/);
  assert.doesNotMatch(promptBuild.systemPrompt, /getwi|<%=?/);
  assert.doesNotMatch(promptBuild.systemPrompt, /status_current_variable|Quy tắc cập nhật biến|updatevariable/i);
  assert.equal(
    promptBuild.privateTaskMessages.length,
    2,
    "custom user block + atDepth world info should both enter private task messages",
  );
  assert.deepEqual(
    promptBuild.privateTaskMessages.map((message) => message.role),
    ["user", "system"],
  );
  assert.deepEqual(
    promptBuild.hostInjections.before.map((entry) => entry.name),
    [
      "Thiết lập thường trực",
      "EJS Tổng hợp",
      "Dữ liệu EJS Tổng hợp",
      "Nội dung chính ngữ nghĩa mở rộng",
      "Tổng hợp sách bên ngoài",
      "MVU Thăm dò tải chậm",
    ],
  );
  assert.deepEqual(
    promptBuild.hostInjections.after.map((entry) => entry.name),
    ["Bắt buộc đặt sau"],
  );
  assert.equal(promptBuild.hostInjections.atDepth.length, 1);
  assert.equal(promptBuild.hostInjections.atDepth[0].depth, 2);
  assert.equal(promptBuild.hostInjectionPlan.before.length, 1);
  assert.equal(promptBuild.hostInjectionPlan.before[0].blockId, "b1");
  assert.equal(promptBuild.hostInjectionPlan.before[0].sourceKey, "worldInfoBefore");
  assert.deepEqual(promptBuild.hostInjectionPlan.before[0].entryNames, [
    "Thiết lập thường trực",
    "EJS Tổng hợp",
    "Dữ liệu EJS Tổng hợp",
    "Nội dung chính ngữ nghĩa mở rộng",
    "Tổng hợp sách bên ngoài",
    "MVU Thăm dò tải chậm",
  ]);
  assert.equal(promptBuild.hostInjectionPlan.after.length, 1);
  assert.equal(promptBuild.hostInjectionPlan.after[0].blockId, "b2");
  assert.equal(promptBuild.hostInjectionPlan.after[0].sourceKey, "worldInfoAfter");
  assert.deepEqual(promptBuild.hostInjectionPlan.after[0].entryNames, ["Bắt buộc đặt sau"]);
  assert.equal(promptBuild.hostInjectionPlan.atDepth.length, 1);
  assert.equal(promptBuild.hostInjectionPlan.atDepth[0].entryName, "Chèn vào sâu");
  assert.equal(typeof promptBuild.debug.worldInfoCacheHit, "boolean");
  assert.equal(promptBuild.executionMessages.length, 4);
  assert.deepEqual(
    promptBuild.executionMessages.map((message) => message.role),
    ["system", "system", "user", "system"],
  );
  assert.deepEqual(
    promptBuild.renderedBlocks.map((block) => block.delivery),
    ["private.system", "private.system", "private.message"],
  );
  assert.equal(promptBuild.additionalMessages.length, 1);
  assert.equal(promptBuild.additionalMessages[0].content, "Đây là một atDepth tin nhắn.");
  assert.equal(promptBuild.debug.mvu.sanitizedFieldCount >= 0, true);

  const noWorldInfoBlockSettings = {
    taskProfiles: {
      recall: {
        activeProfileId: "custom",
        profiles: [
          {
            id: "custom",
            name: "Không có khối Worldbook hiển thị rõ",
            taskType: "recall",
            builtin: false,
            blocks: [
              {
                id: "u1",
                type: "custom",
                content: "Nhân vật: {{charName}}",
                role: "user",
                enabled: true,
                order: 0,
                injectionMode: "append",
              },
            ],
          },
        ],
      },
    },
  };

  const atDepthOnlyPromptBuild = await buildTaskPrompt(
    noWorldInfoBlockSettings,
    "recall",
    {
      taskName: "recall",
      userMessage: "Tiếp tục điều tra",
      recentMessages: "Chúng ta tiếp tục điều tra manh mối đó",
      charName: "Alice",
    },
  );

  assert.equal(atDepthOnlyPromptBuild.debug.worldInfoRequested, true);
  assert.equal(atDepthOnlyPromptBuild.debug.worldInfoAtDepthCount, 1);
  assert.equal(atDepthOnlyPromptBuild.additionalMessages.length, 1);
  assert.equal(
    atDepthOnlyPromptBuild.additionalMessages[0].content,
    "Đây là một atDepth tin nhắn.",
  );
  assert.deepEqual(
    atDepthOnlyPromptBuild.executionMessages.map((message) => message.role),
    ["user", "system"],
  );

  const { initializeHostAdapter } = await import("../host-adapter/index.js");
  const partialBridgeCalls = [];
  const partialBridgeEntriesByWorldbook = {
    "main-book": [createConstantWorldbookEntry(11, "Tên gốc sách chính", "Nội dung sách chính.", "Chú thích sách chính")],
    "side-book": [createConstantWorldbookEntry(12, "Tên gốc tuyến phụ", "Nội dung tuyến phụ.", "Chú thích tuyến phụ")],
    "persona-book": [createConstantWorldbookEntry(13, "Tên gốc nhân cách", "Nội dung nhân cách.", "Chú thích nhân cách")],
    "chat-book": [createConstantWorldbookEntry(14, "Tên gốc trò chuyện", "Nội dung trò chuyện.", "Chú thích trò chuyện")],
  };

  globalThis.SillyTavern = {
    getContext() {
      return {
        name1: "User",
        name2: "Alice",
        chat: [{ is_user: true, mes: "Chúng ta tiếp tục điều tra manh mối đó" }],
        chatMetadata: {
          world: "chat-book",
        },
        extensionSettings: {
          persona_description_lorebook: "persona-book",
        },
      };
    },
  };
  globalThis.getCharWorldbookNames = () => ({
    primary: "main-book",
    additional: ["side-book"],
  });
  globalThis.getWorldbook = async () => {
    throw new Error(
      "legacy getWorldbook should not be used when bridge getWorldbook is available",
    );
  };
  globalThis.getLorebookEntries = async (worldbookName) =>
    (partialBridgeEntriesByWorldbook[worldbookName] || []).map((entry) => ({
      uid: entry.uid,
      comment: entry.comment,
    }));

  initializeHostAdapter({
    worldbookProvider: {
      async getWorldbook(worldbookName) {
        partialBridgeCalls.push(worldbookName);
        return partialBridgeEntriesByWorldbook[worldbookName] || [];
      },
    },
  });

  const partialBridgeWorldInfo = await resolveTaskWorldInfo({
    templateContext: {
      recentMessages: "Chúng ta tiếp tục điều tra manh mối đó",
      charName: "Alice",
    },
    userMessage: "Tiếp tục điều tra",
  });

  assert.deepEqual(partialBridgeCalls, [
    "main-book",
    "side-book",
    "persona-book",
    "chat-book",
  ]);
  assert.deepEqual(
    partialBridgeWorldInfo.beforeEntries.map((entry) => entry.name).sort(),
    ["Chú thích sách chính", "Chú thích tuyến phụ", "Chú thích nhân cách", "Chú thích trò chuyện"].sort(),
  );

  console.log("task-worldinfo tests passed");
} finally {
  if (originalSillyTavern === undefined) {
    delete globalThis.SillyTavern;
  } else {
    globalThis.SillyTavern = originalSillyTavern;
  }

  if (originalGetCharWorldbookNames === undefined) {
    delete globalThis.getCharWorldbookNames;
  } else {
    globalThis.getCharWorldbookNames = originalGetCharWorldbookNames;
  }

  if (originalGetWorldbook === undefined) {
    delete globalThis.getWorldbook;
  } else {
    globalThis.getWorldbook = originalGetWorldbook;
  }

  if (originalGetLorebookEntries === undefined) {
    delete globalThis.getLorebookEntries;
  } else {
    globalThis.getLorebookEntries = originalGetLorebookEntries;
  }

  try {
    const { initializeHostAdapter } = await import("../host-adapter/index.js");
    initializeHostAdapter({});
  } catch {
    // ignore reset failures in test cleanup
  }
}
