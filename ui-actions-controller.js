function getTimerApi(runtime = {}) {
  const rawSetTimeout =
    typeof runtime.setTimeout === "function"
      ? runtime.setTimeout
      : globalThis.setTimeout;
  const rawClearTimeout =
    typeof runtime.clearTimeout === "function"
      ? runtime.clearTimeout
      : globalThis.clearTimeout;

  return {
    setTimeout(...args) {
      return Reflect.apply(rawSetTimeout, globalThis, args);
    },
    clearTimeout(...args) {
      return Reflect.apply(rawClearTimeout, globalThis, args);
    },
  };
}

function hasCompressionMutation(result = {}) {
  return (
    Math.max(0, Number(result?.created) || 0) > 0 ||
    Math.max(0, Number(result?.archived) || 0) > 0
  );
}

function hasSleepMutation(result = {}) {
  return Math.max(0, Number(result?.forgotten) || 0) > 0;
}

function hasConsolidationMutation(result = {}) {
  return (
    Math.max(0, Number(result?.merged) || 0) > 0 ||
    Math.max(0, Number(result?.skipped) || 0) > 0 ||
    Math.max(0, Number(result?.evolved) || 0) > 0 ||
    Math.max(0, Number(result?.connections) || 0) > 0 ||
    Math.max(0, Number(result?.updates) || 0) > 0
  );
}

function findGraphNode(graph, nodeId) {
  if (!graph || !Array.isArray(graph.nodes)) return null;
  return graph.nodes.find((node) => node?.id === nodeId) || null;
}

function isManualEvolutionCandidateNode(node) {
  if (!node || node.archived) return false;
  if (Number(node.level || 0) > 0) return false;
  return !["synopsis", "reflection"].includes(String(node.type || ""));
}

function normalizeManualEvolutionCandidateIds(graph, nodeIds = []) {
  const unique = new Set();
  for (const rawId of Array.isArray(nodeIds) ? nodeIds : []) {
    const nodeId = String(rawId || "").trim();
    if (!nodeId || unique.has(nodeId)) continue;
    const node = findGraphNode(graph, nodeId);
    if (!isManualEvolutionCandidateNode(node)) continue;
    unique.add(nodeId);
  }
  return [...unique];
}

function resolveManualEvolutionCandidates(runtime, graph) {
  const liveRecentIds = normalizeManualEvolutionCandidateIds(
    graph,
    runtime.getLastExtractedItems?.()
      ?.map((item) => item?.id)
      .filter(Boolean) || [],
  );
  if (liveRecentIds.length > 0) {
    return {
      ids: liveRecentIds,
      source: "recent-extract",
    };
  }

  const currentExtractionCount = Math.max(
    0,
    Number(graph?.historyState?.extractionCount) || 0,
  );
  const batchJournal = Array.isArray(graph?.batchJournal) ? graph.batchJournal : [];
  for (let index = batchJournal.length - 1; index >= 0; index -= 1) {
    const entry = batchJournal[index];
    const beforeExtractionCount = Math.max(
      0,
      Number(entry?.stateBefore?.extractionCount) || 0,
    );
    if (beforeExtractionCount >= currentExtractionCount) {
      continue;
    }
    const fallbackIds = normalizeManualEvolutionCandidateIds(
      graph,
      entry?.createdNodeIds || [],
    );
    if (fallbackIds.length > 0) {
      return {
        ids: fallbackIds,
        source: "latest-extraction-batch",
      };
    }
  }

  return {
    ids: [],
    source: "none",
  };
}

function describeManualEvolutionSource(source, count) {
  switch (String(source || "")) {
    case "recent-extract":
      return `Sử dụng trích xuất gần đây ${count} nút`;
    case "latest-extraction-batch":
      return `Sử dụng lô trích xuất đã lưu vào đĩa gần đây nhất ${count} nút`;
    default:
      return `Nút ứng viên ${count} cái`;
  }
}

export async function onViewGraphController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) {
    runtime.toastr.warning("Hiện không có biểu đồ nào được tải");
    return;
  }

  const stats = runtime.getGraphStats(graph);
  const statsText = [
    `Nút: ${stats.activeNodes} Hoạt động / ${stats.archivedNodes} Lưu trữ`,
    `Cạnh: ${stats.totalEdges}`,
    `Tầng xử lý cuối cùng: ${stats.lastProcessedSeq}`,
    `Phân bố loại: ${
      Object.entries(stats.typeCounts)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "(Trống)"
    }`,
  ].join("\n");

  runtime.toastr.info(statsText, "ST-BME Trạng thái biểu đồ", { timeOut: 10000 });
}

export async function onTestEmbeddingController(runtime) {
  const config = runtime.getEmbeddingConfig();
  const validation = runtime.validateVectorConfig(config);
  if (!validation.valid) {
    runtime.toastr.warning(validation.error);
    return;
  }

  runtime.toastr.info("Đang kiểm tra Embedding API Tính kết nối...");
  const result = await runtime.testVectorConnection(config, runtime.getCurrentChatId());

  if (result.success) {
    runtime.toastr.success(`Kết nối thành công! Chiều vector: ${result.dimensions}`);
  } else {
    runtime.toastr.error(`Kết nối thất bại: ${result.error}`);
  }
}

export async function onTestMemoryLLMController(runtime) {
  runtime.toastr.info("Đang kiểm tra ký ức LLM Tính kết nối...");
  const result = await runtime.testLLMConnection();

  if (result.success) {
    runtime.toastr.success(`Kết nối thành công! Chế độ: ${result.mode}`);
  } else {
    runtime.toastr.error(`Kết nối thất bại: ${result.error}`);
  }
}

export async function onFetchMemoryLLMModelsController(runtime) {
  runtime.toastr.info("Đang kéo ký ức LLM Danh sách mô hình...");
  const result = await runtime.fetchMemoryLLMModels();

  if (result.success) {
    runtime.toastr.success(`Đã kéo ${result.models.length} ký ức LLM Mô hình`);
  } else {
    runtime.toastr.error(`Kéo thất bại: ${result.error}`);
  }

  return result;
}

export async function onFetchEmbeddingModelsController(runtime, mode = null) {
  const config = runtime.getEmbeddingConfig(mode);
  const targetMode = mode || config?.mode || "direct";
  const validation = runtime.validateVectorConfig(config);
  if (!validation.valid) {
    runtime.toastr.warning(validation.error);
    return { success: false, models: [], error: validation.error };
  }

  runtime.toastr.info("Đang kéo Embedding Danh sách mô hình...");
  const result = await runtime.fetchAvailableEmbeddingModels(config);

  if (result.success) {
    const modeLabel = targetMode === "backend" ? "Backend" : "Kết nối trực tiếp";
    runtime.toastr.success(
      `Đã kéo ${result.models.length} cái${modeLabel} Embedding Mô hình`,
    );
  } else {
    runtime.toastr.error(`Kéo thất bại: ${result.error}`);
  }

  return result;
}

export async function onManualCompressController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;
  if (!runtime.ensureGraphMutationReady("Nén thủ công")) return;

  const schema = runtime.getSchema();
  const inspection = runtime.inspectCompressionCandidates?.(graph, schema, true);
  if (inspection && !inspection.hasCandidates) {
    runtime.toastr.info(
      String(inspection.reason || "Hiện không có nhóm ứng viên nào có thể nén, lần này không khởi tạo LLM Nén"),
    );
    return {
      handledToast: true,
      requestDispatched: false,
      mutated: false,
      reason: String(inspection.reason || ""),
    };
  }

  const beforeSnapshot = runtime.cloneGraphSnapshot(graph);
  const result = await runtime.compressAll(
    graph,
    schema,
    runtime.getEmbeddingConfig(),
    true,
    undefined,
    undefined,
    runtime.getSettings(),
  );
  const mutated = hasCompressionMutation(result);
  if (mutated) {
    runtime.recordMaintenanceAction?.({
      action: "compress",
      beforeSnapshot,
      mode: "manual",
      summary: runtime.buildMaintenanceSummary?.("compress", result, "manual"),
    });
    await runtime.recordGraphMutation({
      beforeSnapshot,
      artifactTags: ["compression"],
    });
    runtime.toastr.success(
      `Nén thủ công hoàn tất: Tạo mới ${result.created}，Lưu trữ ${result.archived}`,
    );
  } else {
    runtime.toastr.info("Đã thử nén thủ công, nhưng vòng này không tạo ra thay đổi có thể duy trì");
  }

  return {
    handledToast: true,
    requestDispatched: true,
    mutated,
    result,
  };
}

export async function onExportGraphController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;

  const json = runtime.exportGraph(graph);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = runtime.document.createElement("a");
  a.href = url;
  a.download = `st-bme-graph-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);

  runtime.toastr.success("Biểu đồ đã xuất");
}

export async function onViewLastInjectionController(runtime) {
  const content = runtime.getLastInjectionContent();
  if (!content) {
    runtime.toastr.info("Tạm thời không có nội dung chèn vào");
    return;
  }

  const popup = runtime.document.createElement("div");
  popup.style.cssText =
    "position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#1a1a2e;color:#eee;padding:24px;border-radius:12px;max-width:80vw;max-height:80vh;overflow:auto;z-index:99999;white-space:pre-wrap;font-size:13px;box-shadow:0 8px 32px rgba(0,0,0,0.5);";
  popup.textContent = content;

  const close = runtime.document.createElement("button");
  close.textContent = "Đóng";
  close.style.cssText =
    "position:absolute;top:8px;right:12px;background:#e94560;color:white;border:none;padding:4px 12px;border-radius:4px;cursor:pointer;";
  close.onclick = () => popup.remove();
  popup.appendChild(close);

  runtime.document.body.appendChild(popup);
}

export async function onRebuildController(runtime) {
  if (!runtime.confirm("Bạn có chắc chắn muốn tái tạo biểu đồ từ trò chuyện hiện tại không? Thao tác này sẽ xóa dữ liệu biểu đồ hiện có.")) {
    return;
  }
  if (!runtime.ensureGraphMutationReady("Tái tạo biểu đồ")) return;

  const context = runtime.getContext();
  const chat = context?.chat;
  if (!Array.isArray(chat)) {
    runtime.toastr.warning("Ngữ cảnh trò chuyện hiện tại không khả dụng, không thể tái tạo");
    return;
  }

  const previousGraphSnapshot = runtime.getCurrentGraph()
    ? runtime.cloneGraphSnapshot(runtime.getCurrentGraph())
    : runtime.cloneGraphSnapshot(
        runtime.normalizeGraphRuntimeState(
          runtime.createEmptyGraph(),
          runtime.getCurrentChatId(),
        ),
      );
  const previousUiState = runtime.snapshotRuntimeUiState();
  const settings = runtime.getSettings();
  runtime.setRuntimeStatus(
    "Đang tái tạo biểu đồ",
    `Trò chuyện hiện tại ${Array.isArray(chat) ? chat.length : 0} tin nhắn`,
    "running",
  );

  const nextGraph = runtime.normalizeGraphRuntimeState(
    runtime.createEmptyGraph(),
    runtime.getCurrentChatId(),
  );
  nextGraph.batchJournal = [];
  runtime.setCurrentGraph(nextGraph);
  runtime.clearInjectionState();

  try {
    await runtime.prepareVectorStateForReplay(true);
    const replayedBatches = await runtime.replayExtractionFromHistory(chat, settings);
    runtime.clearHistoryDirty(
      runtime.getCurrentGraph(),
      runtime.buildRecoveryResult("full-rebuild", {
        fromFloor: 0,
        batches: replayedBatches,
        path: "full-rebuild",
        detectionSource: "manual-rebuild",
        affectedBatchCount: runtime.getCurrentGraph().batchJournal?.length || 0,
        replayedBatchCount: replayedBatches,
        reason: "Người dùng kích hoạt thủ công tái tạo toàn bộ",
      }),
    );
    runtime.saveGraphToChat({ reason: "manual-rebuild-complete" });
    runtime.setLastExtractionStatus(
      "Tái tạo biểu đồ hoàn tất",
      `Đã phát lại ${replayedBatches} lô trích xuất`,
      "success",
      {
        syncRuntime: false,
      },
    );

    if (runtime.getCurrentGraph().vectorIndexState?.lastWarning) {
      runtime.setRuntimeStatus(
        "Tái tạo biểu đồ hoàn tất",
        `Đã phát lại ${replayedBatches} lô, nhưng vector vẫn cần sửa chữa`,
        "warning",
      );
      runtime.toastr.warning(
        `Biểu đồ đã được tái tạo, "nhưng chỉ mục vector vẫn cần sửa chữa": ${runtime.getCurrentGraph().vectorIndexState.lastWarning}`,
      );
    } else {
      runtime.setRuntimeStatus(
        "Tái tạo biểu đồ hoàn tất",
        `Đã phát lại ${replayedBatches} lô, biểu đồ và chỉ mục vector đã được làm mới`,
        "success",
      );
      runtime.toastr.success("Biểu đồ và chỉ mục vector đã được tái tạo toàn bộ theo trò chuyện hiện tại");
    }
  } catch (error) {
    runtime.setCurrentGraph(
      runtime.normalizeGraphRuntimeState(
        previousGraphSnapshot,
        runtime.getCurrentChatId(),
      ),
    );
    runtime.restoreRuntimeUiState(previousUiState);
    runtime.saveGraphToChat({ reason: "manual-rebuild-restore-previous" });
    runtime.setLastExtractionStatus("Tái tạo biểu đồ thất bại", error?.message || String(error), "error", {
      syncRuntime: true,
    });
    throw new Error(
      `Tái tạo biểu đồ thất bại, "đã khôi phục về trạng thái trước khi tái tạo": ${error?.message || error}`,
    );
  } finally {
    runtime.refreshPanelLiveState();
  }
}

export async function onImportGraphController(runtime) {
  if (!runtime.ensureGraphMutationReady("Nhập biểu đồ")) {
    return { cancelled: true };
  }

  const input = runtime.document.createElement("input");
  input.type = "file";
  input.accept = ".json";

  return await new Promise((resolve, reject) => {
    const timers = getTimerApi(runtime);
    let settled = false;
    let focusTimer = null;

    const cleanup = () => {
      if (focusTimer) {
        timers.clearTimeout(focusTimer);
        focusTimer = null;
      }
      input.onchange = null;
      runtime.window.removeEventListener("focus", onWindowFocus, true);
    };

    const finish = (value, isError = false) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (isError) {
        reject(value);
      } else {
        resolve(value);
      }
    };

    const onWindowFocus = () => {
      focusTimer = timers.setTimeout(() => {
        if (!settled) {
          finish({ cancelled: true });
        }
      }, 180);
    };

    runtime.window.addEventListener("focus", onWindowFocus, true);
    input.addEventListener(
      "cancel",
      () => {
        finish({ cancelled: true });
      },
      { once: true },
    );

    input.onchange = async (event) => {
      const file = event.target.files?.[0];
      if (!file) {
        finish({ cancelled: true });
        return;
      }

      try {
        const text = await file.text();
        const importedGraph = runtime.normalizeGraphRuntimeState(
          runtime.importGraph(text),
          runtime.getCurrentChatId(),
        );
        runtime.setCurrentGraph(importedGraph);
        runtime.markVectorStateDirty("Sau khi nhập biểu đồ cần tái tạo chỉ mục vector");
        runtime.setExtractionCount(0);
        runtime.setLastExtractedItems([]);
        runtime.updateLastRecalledItems(importedGraph.lastRecallResult || []);
        runtime.clearInjectionState();
        runtime.saveGraphToChat({ reason: "graph-import-complete" });
        runtime.toastr.success("Biểu đồ đã được nhập");
        finish({ imported: true, handledToast: true });
      } catch (err) {
        const error =
          err instanceof Error ? err : new Error(String(err || "Nhập thất bại"));
        runtime.toastr.error(`Nhập thất bại: ${error.message}`);
        error._stBmeToastHandled = true;
        finish(error, true);
      }
    };

    input.click();
  });
}

export async function onRebuildVectorIndexController(runtime, range = null) {
  if (!runtime.ensureGraphMutationReady(range ? "Tái tạo vector theo phạm vi" : "Tái tạo vector")) return;
  runtime.ensureCurrentGraphRuntimeState();

  const config = runtime.getEmbeddingConfig();
  const validation = runtime.validateVectorConfig(config);
  if (!validation.valid) {
    runtime.toastr.warning(validation.error);
    return;
  }

  const vectorController = runtime.beginStageAbortController("vector");
  try {
    const result = await runtime.syncVectorState({
      force: true,
      purge: runtime.isBackendVectorConfig(config) && !range,
      range,
      signal: vectorController.signal,
    });

    runtime.saveGraphToChat({ reason: "vector-rebuild-complete" });
    if (result?.aborted) {
      return;
    }
    if (result?.error) {
      throw new Error(result.error);
    }
    runtime.toastr.success(
      range
        ? `Tái tạo vector theo phạm vi hoàn tất:indexed=${result.stats.indexed}, pending=${result.stats.pending}`
        : `Tái tạo vector trò chuyện hiện tại hoàn tất:indexed=${result.stats.indexed}, pending=${result.stats.pending}`,
    );
  } finally {
    runtime.finishStageAbortController("vector", vectorController);
    runtime.refreshPanelLiveState();
  }
}

export async function onReembedDirectController(runtime) {
  const config = runtime.getEmbeddingConfig();
  if (!runtime.isDirectVectorConfig(config)) {
    runtime.toastr.info("Hiện tại không phải chế độ kết nối trực tiếp, không cần thực hiện nhúng lại");
    return;
  }

  await runtime.onRebuildVectorIndex();
}

export async function onManualSleepController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;
  if (!runtime.ensureGraphMutationReady("Thực thi lãng quên")) return;

  const beforeSnapshot = runtime.cloneGraphSnapshot(graph);
  const result = runtime.sleepCycle(graph, runtime.getSettings());
  const mutated = hasSleepMutation(result);
  if (mutated) {
    runtime.recordMaintenanceAction?.({
      action: "sleep",
      beforeSnapshot,
      mode: "manual",
      summary: runtime.buildMaintenanceSummary?.("sleep", result, "manual"),
    });
    await runtime.recordGraphMutation({
      beforeSnapshot,
      artifactTags: ["sleep"],
    });
    runtime.toastr.success(`Thực thi lãng quên hoàn tất: Lưu trữ ${result.forgotten} nút`);
  } else {
    runtime.toastr.info(
      "Hiện tại không có nút nào đủ điều kiện lãng quên. Thao tác này chỉ dọn dẹp biểu đồ cục bộ, sẽ không gửi LLM yêu cầu.",
    );
  }
  return {
    handledToast: true,
    requestDispatched: false,
    mutated,
    result,
  };
}

export async function onManualSynopsisController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;
  if (!runtime.ensureGraphMutationReady("Cập nhật tóm tắt")) return;

  const beforeSnapshot = runtime.cloneGraphSnapshot(graph);
  await runtime.generateSynopsis({
    graph,
    schema: runtime.getSchema(),
    currentSeq: runtime.getCurrentChatSeq(),
    customPrompt: undefined,
    settings: runtime.getSettings(),
  });
  await runtime.recordGraphMutation({
    beforeSnapshot,
    artifactTags: ["synopsis"],
  });
  runtime.toastr.success("Tạo tóm tắt hoàn tất");
}

export async function onManualEvolveController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;
  if (!runtime.ensureGraphMutationReady("Ép buộc tiến hóa")) return;

  const embeddingConfig = runtime.getEmbeddingConfig();
  const vectorValidation = runtime.validateVectorConfig?.(embeddingConfig);
  if (vectorValidation && !vectorValidation.valid) {
    runtime.toastr.warning(vectorValidation.error);
    return {
      handledToast: true,
      requestDispatched: false,
      mutated: false,
      reason: vectorValidation.error,
    };
  }

  const candidateResolution = resolveManualEvolutionCandidates(runtime, graph);
  const candidateIds = candidateResolution.ids;
  if (candidateIds.length === 0) {
    runtime.toastr.info("Hiện tại không có nút trích xuất gần đây nào có thể dùng để tiến hóa, lần này không phát lệnh yêu cầu tích hợp");
    return {
      handledToast: true,
      requestDispatched: false,
      mutated: false,
      reason: "no-candidates",
    };
  }

  const beforeSnapshot = runtime.cloneGraphSnapshot(graph);
  const settings = runtime.getSettings();
  const result = await runtime.consolidateMemories({
    graph,
    newNodeIds: candidateIds,
    embeddingConfig,
    customPrompt: undefined,
    settings,
    options: {
      neighborCount: settings.consolidationNeighborCount,
      conflictThreshold: settings.consolidationThreshold,
    },
  });
  const mutated = hasConsolidationMutation(result);
  const sourceLabel = describeManualEvolutionSource(
    candidateResolution.source,
    candidateIds.length,
  );
  if (mutated) {
    runtime.recordMaintenanceAction?.({
      action: "consolidate",
      beforeSnapshot,
      mode: "manual",
      summary: runtime.buildMaintenanceSummary?.("consolidate", result, "manual"),
    });
    await runtime.recordGraphMutation({
      beforeSnapshot,
      artifactTags: ["consolidation"],
    });
    runtime.toastr.success(
      `Ép buộc tiến hóa hoàn tất: Hợp nhất ${result.merged}，Bỏ qua ${result.skipped}，Giữ lại ${result.kept}，Tiến hóa ${result.evolved}，Liên kết mới ${result.connections}，Cập nhật hồi tố ${result.updates}。${sourceLabel}。`,
    );
  } else {
    runtime.toastr.info(
      `Đã hoàn tất phán đoán tích hợp, nhưng vòng này không tạo ra thay đổi biểu đồ.${sourceLabel}。`,
    );
  }

  return {
    handledToast: true,
    requestDispatched: true,
    mutated,
    result,
    candidateSource: candidateResolution.source,
  };
}

export async function onUndoLastMaintenanceController(runtime) {
  const graph = runtime.getCurrentGraph();
  if (!graph) return;
  if (!runtime.ensureGraphMutationReady("Hoàn tác bảo trì gần đây")) return;

  const result = runtime.undoLastMaintenance?.();
  if (!result?.ok) {
    runtime.toastr.warning(result?.reason || "Hoàn tác bảo trì gần đây thất bại");
    return { handledToast: true };
  }

  runtime.markVectorStateDirty?.("Sau khi hoàn tác bảo trì cần tái tạo chỉ mục vector");
  runtime.saveGraphToChat?.({ reason: "maintenance-undo-complete" });
  runtime.refreshPanelLiveState?.();
  runtime.toastr.success(
    `Đã hoàn tác bảo trì gần đây:${result.entry?.summary || result.entry?.action || "Thao tác không xác định"}`,
  );
  return {
    handledToast: true,
    result,
  };
}
