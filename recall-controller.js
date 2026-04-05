// ST-BME: Bộ điều khiển phân tích đầu vào và chèn vào gợi nhớ (Hàm thuần túy)

export function buildRecallRecentMessagesController(
  chat,
  limit,
  syntheticUserMessage = "",
  runtime,
) {
  if (!Array.isArray(chat) || limit <= 0) return [];

  const recentMessages = [];
  for (
    let index = chat.length - 1;
    index >= 0 && recentMessages.length < limit;
    index--
  ) {
    const message = chat[index];
    if (message?.is_system) continue;
    recentMessages.unshift(runtime.formatRecallContextLine(message));
  }

  const normalizedSynthetic =
    runtime.normalizeRecallInputText(syntheticUserMessage);
  if (!normalizedSynthetic) return recentMessages;

  const syntheticLine = `[user]: ${normalizedSynthetic}`;
  if (recentMessages[recentMessages.length - 1] !== syntheticLine) {
    recentMessages.push(syntheticLine);
    while (recentMessages.length > limit) {
      recentMessages.shift();
    }
  }

  return recentMessages;
}

export function getRecallUserMessageSourceLabelController(source) {
  switch (source) {
    case "send-intent":
      return "Ý định gửi";
    case "chat-tail-user":
      return "Tầng người dùng hiện tại";
    case "message-sent":
      return "Tầng người dùng đã gửi";
    case "chat-last-user":
      return "Tầng người dùng cuối cùng trong lịch sử";
    default:
      return "Không xác định";
  }
}

export function resolveRecallInputController(
  chat,
  recentContextMessageLimit,
  override = null,
  runtime,
) {
  const overrideText = runtime.normalizeRecallInputText(
    override?.userMessage || override?.overrideUserMessage || "",
  );
  if (overrideText) {
    return {
      userMessage: overrideText,
      generationType: String(override?.generationType || "normal"),
      targetUserMessageIndex: Number.isFinite(override?.targetUserMessageIndex)
        ? override.targetUserMessageIndex
        : null,
      source: String(
        override?.lockedSource ||
          override?.source ||
          override?.overrideSource ||
          "override",
      ),
      sourceLabel: String(
        override?.lockedSourceLabel ||
          override?.sourceLabel ||
          override?.overrideSourceLabel ||
          "Chặn trước khi gửi",
      ),
      reason: String(
        override?.lockedReason ||
          override?.reason ||
          override?.overrideReason ||
          "override-bound",
      ),
      sourceCandidates: Array.isArray(override?.sourceCandidates)
        ? override.sourceCandidates.map((candidate) => ({ ...candidate }))
        : [],
      recentMessages: runtime.buildRecallRecentMessages(
        chat,
        recentContextMessageLimit,
        override?.includeSyntheticUserMessage === false ? "" : overrideText,
      ),
    };
  }

  const latestUserMessage = runtime.getLatestUserChatMessage(chat);
  const latestUserText = runtime.normalizeRecallInputText(
    latestUserMessage?.mes || "",
  );
  const lastNonSystemMessage = runtime.getLastNonSystemChatMessage(chat);
  const tailUserText = lastNonSystemMessage?.is_user
    ? runtime.normalizeRecallInputText(lastNonSystemMessage?.mes || "")
    : "";
  const pendingIntentText = runtime.isFreshRecallInputRecord(
    runtime.pendingRecallSendIntent,
  )
    ? runtime.pendingRecallSendIntent.text
    : "";
  const sentUserText = runtime.isFreshRecallInputRecord(
    runtime.lastRecallSentUserMessage,
  )
    ? runtime.lastRecallSentUserMessage.text
    : "";

  let userMessage = "";
  let source = "";
  let syntheticUserMessage = "";

  if (pendingIntentText) {
    userMessage = pendingIntentText;
    source = "send-intent";
    syntheticUserMessage = pendingIntentText;
  } else if (tailUserText) {
    userMessage = tailUserText;
    source = "chat-tail-user";
  } else if (sentUserText) {
    userMessage = sentUserText;
    source = "message-sent";
    if (!latestUserText || latestUserText !== sentUserText) {
      syntheticUserMessage = sentUserText;
    }
  } else if (latestUserText) {
    userMessage = latestUserText;
    source = "chat-last-user";
  }

  return {
    userMessage,
    generationType: "normal",
    targetUserMessageIndex: null,
    source,
    sourceLabel: runtime.getRecallUserMessageSourceLabel(source),
    reason: userMessage ? `${source || "unknown"}-selected` : "no-recall-input",
    sourceCandidates: [],
    recentMessages: runtime.buildRecallRecentMessages(
      chat,
      recentContextMessageLimit,
      syntheticUserMessage,
    ),
  };
}

export function applyRecallInjectionController(
  settings,
  recallInput,
  recentMessages,
  result,
  runtime,
) {
  const injectionText = runtime
    .formatInjection(result, runtime.getSchema())
    .trim();
  runtime.setLastInjectionContent(injectionText);

  const retrievalMeta = result?.meta?.retrieval || {};
  const llmMeta = retrievalMeta.llm || {
    status: settings.recallEnableLLM ? "unknown" : "disabled",
    reason: settings.recallEnableLLM ? "Không được cung cấp LLM Trạng thái" : "LLM Xếp hạng tinh chỉnh đã tắt",
    candidatePool: 0,
  };
  const deliveryMode =
    String(recallInput?.deliveryMode || "immediate").trim() || "immediate";

  if (injectionText) {
    const tokens = runtime.estimateTokens(injectionText);
    runtime.console.log(
      `[ST-BME] Chèn vào ${tokens} Ước tính tokens, Core=${result.stats.coreCount}, Recall=${result.stats.recallCount}`,
    );
    runtime.persistRecallInjectionRecord?.({
      recallInput,
      result,
      injectionText,
      tokenEstimate: tokens,
    });
  }

  let injectionTransport = {
    applied: false,
    source: "deferred",
    mode: "deferred",
  };
  if (deliveryMode === "immediate") {
    injectionTransport =
      runtime.applyModuleInjectionPrompt(injectionText, settings) ||
      injectionTransport;
  }
  runtime.recordInjectionSnapshot("recall", {
    taskType: "recall",
    source: recallInput.source,
    sourceLabel: recallInput.sourceLabel,
    reason: recallInput.reason || "",
    sourceCandidates: Array.isArray(recallInput.sourceCandidates)
      ? recallInput.sourceCandidates.map((candidate) => ({ ...candidate }))
      : [],
    hookName: recallInput.hookName,
    recentMessages,
    selectedNodeIds: result.selectedNodeIds || [],
    retrievalMeta,
    llmMeta,
    stats: result.stats || {},
    injectionText,
    deliveryMode,
    applicationMode:
      deliveryMode === "immediate" ? "injection" : "pending-rewrite",
    rewrite: {
      applied: false,
      path: "",
      field: "",
      reason:
        deliveryMode === "immediate"
          ? "immediate-injection"
          : "awaiting-generation-payload-rewrite",
    },
    transport: injectionTransport,
  });

  runtime.setCurrentGraphLastRecallResult(result.selectedNodeIds);
  runtime.updateLastRecalledItems(result.selectedNodeIds || []);
  runtime.saveGraphToChat({ reason: "recall-result-updated" });

  const llmLabel =
    llmMeta.status === "llm"
      ? "LLM Xếp hạng tinh chỉnh hoàn tất"
      : llmMeta.status === "fallback"
        ? "LLM Khôi phục chấm điểm"
        : llmMeta.status === "disabled"
          ? "Chỉ sắp xếp theo chấm điểm"
          : "Gợi nhớ hoàn tất";
  const hookLabel = runtime.getRecallHookLabel(recallInput.hookName);
  runtime.setLastRecallStatus(
    llmLabel,
    [
      hookLabel,
      recallInput.sourceLabel,
      deliveryMode === "immediate" ? "Chèn vào tức thì" : "Đang chờ lượt này rewrite",
      `ctx ${recentMessages.length}`,
      `vector ${retrievalMeta.vectorHits ?? 0}`,
      retrievalMeta.vectorMergedHits
        ? `merged ${retrievalMeta.vectorMergedHits}`
        : "",
      `diffusion ${retrievalMeta.diffusionHits ?? 0}`,
      retrievalMeta.candidatePoolAfterDpp
        ? `dpp ${retrievalMeta.candidatePoolAfterDpp}`
        : "",
      `llm pool ${llmMeta.candidatePool ?? 0}`,
      `recall ${result.stats.recallCount}`,
    ]
      .filter(Boolean)
      .join(" · "),
    llmMeta.status === "fallback" ? "warning" : "success",
    {
      syncRuntime: true,
      toastKind: "",
    },
  );

  if (llmMeta.status === "fallback") {
    const now = Date.now();
    if (now - runtime.getLastRecallFallbackNoticeAt() > 15000) {
      runtime.setLastRecallFallbackNoticeAt(now);
      runtime.toastr.warning(
        llmMeta.reason || "LLM Xếp hạng tinh chỉnh không thành công, đã chuyển sang sắp xếp theo chấm điểm và tiếp tục chèn vào ký ức",
        "ST-BME Lời nhắc gợi nhớ",
        { timeOut: 4500 },
      );
    }
  }

  return {
    injectionText,
    retrievalMeta,
    llmMeta,
    transport: injectionTransport,
    deliveryMode,
  };
}

export async function runRecallController(runtime, options = {}) {
  console.warn("[ST-BME:DIAG:RECALL] runRecallController entered");
  if (runtime.getIsRecalling()) {
    runtime.abortRecallStageWithReason("Gợi nhớ cũ đã hủy, đang khởi động gợi nhớ mới");
    const settle = await runtime.waitForActiveRecallToSettle();
    if (!settle.settled && runtime.getIsRecalling()) {
      console.warn("[ST-BME:DIAG:RECALL] EXIT: Gợi nhớ lượt trước vẫn đang dọn dẹp");
      runtime.setLastRecallStatus(
        "Gợi nhớ bận",
        "Gợi nhớ lượt trước vẫn đang dọn dẹp, vui lòng thử lại sau",
        "warning",
        {
          syncRuntime: true,
        },
      );
      return runtime.createRecallRunResult("skipped", {
        reason: "Gợi nhớ lượt trước vẫn đang dọn dẹp",
      });
    }
  }

  const hasGraph = !!runtime.getCurrentGraph();
  console.warn("[ST-BME:DIAG:RECALL] hasGraph:", hasGraph);
  if (!hasGraph) {
    console.warn("[ST-BME:DIAG:RECALL] EXIT: Hiện tại không có biểu đồ");
    return runtime.createRecallRunResult("skipped", {
      reason: "Hiện tại không có biểu đồ",
    });
  }

  const settings = runtime.getSettings();
  console.warn("[ST-BME:DIAG:RECALL] settings.enabled:", settings.enabled, "recallEnabled:", settings.recallEnabled);
  if (!settings.enabled || !settings.recallEnabled) {
    console.warn("[ST-BME:DIAG:RECALL] EXIT: Tính năng gợi nhớ chưa bật");
    return runtime.createRecallRunResult("skipped", {
      reason: "Tính năng gợi nhớ chưa bật",
    });
  }
  const isReadableForRecall =
    typeof runtime.isGraphReadableForRecall === "function"
      ? runtime.isGraphReadableForRecall()
      : runtime.isGraphReadable();
  const chatId = typeof runtime.getCurrentChatId === "function" ? runtime.getCurrentChatId() : "(no fn)";
  const loadState = runtime.getGraphPersistenceLoadState?.() || "(no fn)";
  console.warn("[ST-BME:DIAG:RECALL] isReadableForRecall:", isReadableForRecall, "chatId:", chatId, "loadState:", loadState);
  if (!isReadableForRecall) {
    const reason = runtime.getGraphMutationBlockReason("Gợi nhớ");
    console.warn("[ST-BME:DIAG:RECALL] EXIT: Biểu đồ không thể đọc -", reason);
    runtime.setLastRecallStatus("Đang chờ tải biểu đồ", reason, "warning", {
      syncRuntime: true,
    });
    return runtime.createRecallRunResult("skipped", {
      reason,
    });
  }
  if (runtime.isGraphMetadataWriteAllowed()) {
    if (!(await runtime.recoverHistoryIfNeeded("pre-recall"))) {
      return runtime.createRecallRunResult("skipped", {
        reason: "Khôi phục lịch sử chưa sẵn sàng",
      });
    }
  }

  const context = runtime.getContext();
  const chat = context.chat;
  if (!chat || chat.length === 0) {
    return runtime.createRecallRunResult("skipped", {
      reason: "Trò chuyện hiện tại đang trống",
    });
  }

  const runId = runtime.nextRecallRunSequence();
  let recallPromise = null;
  recallPromise = (async () => {
    runtime.setIsRecalling(true);
    const recallController = runtime.beginStageAbortController("recall");
    const recallSignal = recallController.signal;
    if (options.signal) {
      if (options.signal.aborted) {
        recallController.abort(
          options.signal.reason || runtime.createAbortError("Máy chủ đã chấm dứt tạo"),
        );
      } else {
        options.signal.addEventListener(
          "abort",
          () =>
            recallController.abort(
              options.signal.reason ||
                runtime.createAbortError("Máy chủ đã chấm dứt tạo"),
            ),
          { once: true },
        );
      }
    }

    try {
      await runtime.ensureVectorReadyIfNeeded("pre-recall", recallSignal);
      const recentContextMessageLimit = runtime.clampInt(
        settings.recallLlmContextMessages,
        4,
        0,
        20,
      );
      const recallInput = runtime.resolveRecallInput(
        chat,
        recentContextMessageLimit,
        options,
      );
      const userMessage = recallInput.userMessage;
      const recentMessages = recallInput.recentMessages;

      if (!userMessage) {
        return runtime.createRecallRunResult("skipped", {
          reason: "Hiện tại không có đầu vào của người dùng nào có thể dùng cho gợi nhớ",
        });
      }

      recallInput.hookName = options.hookName || "";
      recallInput.deliveryMode =
        String(options.deliveryMode || "immediate").trim() || "immediate";

      runtime.console.log("[ST-BME] Bắt đầu gợi nhớ", {
        source: recallInput.source,
        sourceLabel: recallInput.sourceLabel,
        hookName: recallInput.hookName,
        userMessageLength: userMessage.length,
        recentMessages: recentMessages.length,
        runId,
      });
      runtime.setLastRecallStatus(
        "Đang gợi nhớ",
        [
          runtime.getRecallHookLabel(recallInput.hookName),
          `Nguồn ${recallInput.sourceLabel}`,
          `Ngữ cảnh ${recentMessages.length} Mục`,
          `Độ dài tin nhắn người dùng hiện tại ${userMessage.length}`,
        ]
          .filter(Boolean)
          .join(" · "),
        "running",
        { syncRuntime: true },
      );
      if (recallInput.source === "send-intent") {
        runtime.setPendingRecallSendIntent(runtime.createRecallInputRecord());
      }

      const cachedRecallPayload =
        options.cachedRecallPayload &&
        typeof options.cachedRecallPayload === "object"
          ? options.cachedRecallPayload
          : null;
      if (cachedRecallPayload?.result) {
        // Cached planner handoff is already the authoritative source for this
        // generation, so any leftover send-intent snapshot must be cleared to
        // avoid leaking stale input into a later fallback recall path.
        runtime.setPendingRecallSendIntent?.(runtime.createRecallInputRecord());
        const cachedResult = cachedRecallPayload.result;
        const recentMessages = Array.isArray(cachedRecallPayload.recentMessages)
          ? cachedRecallPayload.recentMessages.map((item) => String(item || ""))
          : recallInput.recentMessages;
        const applied = runtime.applyRecallInjection(
          settings,
          recallInput,
          recentMessages,
          cachedResult,
        );
        runtime.consumePlannerRecallHandoff?.(cachedRecallPayload.chatId, {
          handoffId: cachedRecallPayload.handoffId,
        });
        return runtime.createRecallRunResult("completed", {
          reason: cachedRecallPayload.reason || "planner-handoff-reused",
          selectedNodeIds: cachedResult.selectedNodeIds || [],
          injectionText: applied?.injectionText || "",
          retrievalMeta: applied?.retrievalMeta || {},
          llmMeta: applied?.llmMeta || {},
          transport: applied?.transport || {
            applied: false,
            source: "none",
            mode: "none",
          },
          deliveryMode:
            applied?.deliveryMode ||
            String(recallInput?.deliveryMode || "immediate").trim() ||
            "immediate",
          source: recallInput?.source || cachedRecallPayload.source || "",
          sourceLabel:
            recallInput?.sourceLabel || cachedRecallPayload.sourceLabel || "",
          hookName: recallInput?.hookName || "",
          sourceCandidates: Array.isArray(recallInput?.sourceCandidates)
            ? recallInput.sourceCandidates.map((candidate) => ({
                ...candidate,
              }))
            : [],
          stats: cachedResult?.stats || {},
        });
      }

      const result = await runtime.retrieve({
        graph: runtime.getCurrentGraph(),
        userMessage,
        recentMessages,
        embeddingConfig: runtime.getEmbeddingConfig(),
        schema: runtime.getSchema(),
        signal: recallSignal,
        settings,
        onStreamProgress: ({ previewText, receivedChars }) => {
          const preview =
            previewText?.length > 60
              ? "…" + previewText.slice(-60)
              : previewText || "";
          runtime.setLastRecallStatus(
            "AI Đang tạo",
            `${preview}  [${receivedChars}Chữ]`,
            "running",
            { syncRuntime: true, noticeMarquee: true },
          );
        },
        options: runtime.buildRecallRetrieveOptions(settings, context),
      });

      const applied = runtime.applyRecallInjection(
        settings,
        recallInput,
        recentMessages,
        result,
      );
      return runtime.createRecallRunResult("completed", {
        reason: "Gợi nhớ hoàn tất",
        selectedNodeIds: result.selectedNodeIds || [],
        injectionText: applied?.injectionText || "",
        retrievalMeta: applied?.retrievalMeta || {},
        llmMeta: applied?.llmMeta || {},
        transport: applied?.transport || {
          applied: false,
          source: "none",
          mode: "none",
        },
        deliveryMode:
          applied?.deliveryMode ||
          String(recallInput?.deliveryMode || "immediate").trim() ||
          "immediate",
        source: recallInput?.source || "",
        sourceLabel: recallInput?.sourceLabel || "",
        hookName: recallInput?.hookName || "",
        sourceCandidates: Array.isArray(recallInput?.sourceCandidates)
          ? recallInput.sourceCandidates.map((candidate) => ({ ...candidate }))
          : [],
        stats: result?.stats || {},
      });
    } catch (e) {
      if (runtime.isAbortError(e)) {
        runtime.setLastRecallStatus(
          "Gợi nhớ đã chấm dứt",
          e?.message || "Đã chấm dứt thủ công gợi nhớ hiện tại",
          "warning",
          {
            syncRuntime: true,
          },
        );
        return runtime.createRecallRunResult("aborted", {
          reason: e?.message || "Gợi nhớ đã chấm dứt",
        });
      }
      runtime.console.error("[ST-BME] Gợi nhớ thất bại:", e);
      const message = e?.message || String(e);
      runtime.setLastRecallStatus("Gợi nhớ thất bại", message, "error", {
        syncRuntime: true,
        toastKind: "",
      });
      runtime.toastr.error(`Gợi nhớ thất bại: ${message}`);
      return runtime.createRecallRunResult("failed", {
        reason: message,
      });
    } finally {
      runtime.finishStageAbortController("recall", recallController);
      runtime.setIsRecalling(false);
      if (runtime.getActiveRecallPromise() === recallPromise) {
        runtime.setActiveRecallPromise(null);
      }
      runtime.refreshPanelLiveState();
    }
  })();

  runtime.setActiveRecallPromise(recallPromise);
  return await recallPromise;
}
