import assert from "node:assert/strict";

import {
  addNode,
  createEmptyGraph,
  createNode,
  deserializeGraph,
  findLatestNode,
  serializeGraph,
} from "../graph.js";

const graph = createEmptyGraph();
const objectiveNode = createNode({
  type: "character",
  fields: { name: "Eileen", state: "Bình tĩnh" },
  seq: 1,
});
const povNode = createNode({
  type: "character",
  fields: { name: "Eileen", state: "Hoài nghi tất cả" },
  seq: 2,
  scope: {
    layer: "pov",
    ownerType: "character",
    ownerId: "Eileen",
    ownerName: "Eileen",
    regionPrimary: "Tháp đồng hồ",
  },
});
addNode(graph, objectiveNode);
addNode(graph, povNode);

const latestObjective = findLatestNode(
  graph,
  "character",
  "Eileen",
  "name",
  { layer: "objective" },
);
const latestPov = findLatestNode(
  graph,
  "character",
  "Eileen",
  "name",
  {
    layer: "pov",
    ownerType: "character",
    ownerId: "Eileen",
    ownerName: "Eileen",
  },
);

assert.equal(latestObjective?.id, objectiveNode.id);
assert.equal(latestPov?.id, povNode.id);

const legacyGraph = deserializeGraph({
  version: 5,
  lastProcessedSeq: 0,
  nodes: [
    {
      id: "legacy-1",
      type: "event",
      fields: { title: "Sự kiện cũ", summary: "Tóm tắt cũ" },
      seq: 0,
      seqRange: [0, 0],
      archived: false,
      importance: 5,
      createdTime: 1,
      accessCount: 0,
      lastAccessTime: 1,
      level: 0,
      parentId: null,
      childIds: [],
      prevId: null,
      nextId: null,
      clusters: [],
    },
  ],
  edges: [],
});
assert.equal(legacyGraph.nodes[0]?.scope?.layer, "objective");
assert.equal(legacyGraph.version, 6);

const restored = deserializeGraph(serializeGraph(graph));
assert.equal(restored.nodes.find((node) => node.id === povNode.id)?.scope?.ownerType, "character");
assert.equal(restored.nodes.find((node) => node.id === povNode.id)?.scope?.regionPrimary, "Tháp đồng hồ");

console.log("scoped-memory tests passed");
