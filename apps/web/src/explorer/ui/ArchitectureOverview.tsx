import { useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import type { AnalysisIssueStatus, GraphNode } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import {
  ARCHITECTURE_GROUP_DEFINITIONS,
  buildArchitectureSummary,
  type ArchitectureConnection,
  type ArchitectureGroup,
  type ArchitectureGroupId,
} from "../model/architecture-summary";
import { buildCoverageReport, COVERAGE_STATUS_DESCRIPTORS } from "../model/coverage";
import { buildLanguageInventory, sourcePathsForDataset } from "../model/language-inventory";
import { LAYER_META_BY_KIND, type NodeLayerKind } from "../model/graph-projection";
import { ExplorerIcon } from "./ExplorerIcon";
import { SourceReferenceList } from "./SourceReferenceList";

interface ArchitectureOverviewProps {
  readonly dataset: ExplorerDataset;
  readonly onOpenGraph: () => void;
  readonly onOpenTrace: () => void;
  readonly onInspectNode: (id: string) => void;
  readonly onInspect: (id: string) => void;
  readonly onFilterLayerJump: (kind: NodeLayerKind) => void;
}

interface GroupNodeData extends Record<string, unknown> {
  readonly group: ArchitectureGroup;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

type GroupFlowNode = Node<GroupNodeData, "architecture-group">;

interface GroupEdgeData extends Record<string, unknown> {
  readonly connection: ArchitectureConnection;
}

type GroupFlowEdge = Edge<GroupEdgeData, "smoothstep">;

function groupColor(connection: ArchitectureConnection): string {
  if (connection.statusCounts.ambiguous > 0) return "#e8796f";
  if (connection.statusCounts.candidate > 0) return "#e6a84b";
  return "#7189ff";
}

function connectionLabel(connection: ArchitectureConnection): string {
  const statuses = [
    connection.statusCounts.confirmed > 0 && `${connection.statusCounts.confirmed} confirmed`,
    connection.statusCounts.candidate > 0 && `${connection.statusCounts.candidate} candidate`,
    connection.statusCounts.ambiguous > 0 && `${connection.statusCounts.ambiguous} ambiguous`,
  ].filter((value): value is string => Boolean(value));
  return statuses.join(" · ");
}

function GroupNode({ data }: NodeProps<GroupFlowNode>) {
  const { group, selected, onSelect } = data;
  const findingCount = group.issues.length + group.unresolved.length;

  return (
    <div className={`cs-architecture-group-node cs-architecture-group-node--${group.definition.id}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button
        type="button"
        className={`cs-architecture-group-button ${selected ? "is-selected" : ""}`}
        aria-pressed={selected}
        aria-label={`${group.definition.label}, ${group.nodes.length} analyzed elements, ${findingCount} findings`}
        onClick={onSelect}
        data-testid={`architecture-group-${group.definition.id}`}
      >
        <span className="cs-architecture-group-topline">
          <span className="cs-architecture-group-glyph" aria-hidden="true">
            {group.definition.id === "frontend" ? "UI" :
              group.definition.id === "api" ? "API" :
                group.definition.id === "services" ? "ƒ" :
                  group.definition.id === "data" ? "DB" : "↗"}
          </span>
          <span className="cs-architecture-group-count">
            {group.nodes.length.toLocaleString()} {group.nodes.length === 1 ? "element" : "elements"}
          </span>
        </span>
        <strong>{group.definition.label}</strong>
        <span className="cs-architecture-group-description">{group.definition.description}</span>
        <span className={`cs-architecture-group-findings ${findingCount > 0 ? "has-findings" : ""}`}>
          {findingCount > 0 ? `${findingCount} finding${findingCount === 1 ? "" : "s"}` : "No findings recorded"}
        </span>
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

const groupNodeTypes: NodeTypes = { "architecture-group": GroupNode };

function groupPosition(id: ArchitectureGroupId): { x: number; y: number } {
  switch (id) {
    case "frontend":
      return { x: 20, y: 120 };
    case "api":
      return { x: 320, y: 120 };
    case "services":
      return { x: 620, y: 120 };
    case "data":
      return { x: 920, y: 120 };
    case "modules":
      return { x: 320, y: 390 };
  }
}

function issueContext(status: AnalysisIssueStatus): { readonly why: string; readonly nextStep: string } {
  switch (status) {
    case "unresolved":
      return {
        why: "The analyzer could not confirm a destination. This is a visibility gap, not proof that the runtime connection is broken.",
        nextStep: "Review the evidence and verify dynamic values, relative URLs, route mounts, or runtime configuration.",
      };
    case "ambiguous":
      return {
        why: "The available evidence does not support one unambiguous connection.",
        nextStep: "Compare the candidate registrations and dispatch evidence before relying on a single route.",
      };
    case "unsupported":
      return {
        why: "This source pattern is outside the analyzer's supported static model, so its runtime behavior is not established here.",
        nextStep: "Inspect the cited source and confirm the behavior manually or express it using a supported pattern.",
      };
    case "skipped":
      return {
        why: "The analyzer intentionally excluded this item from normal request-flow resolution.",
        nextStep: "Check whether the excluded item matters to the request path you are investigating.",
      };
  }
}

function technicalLabel(node: GraphNode): string {
  return `${node.label} · ${node.source.path}:${node.source.range.start.line}`;
}

export function ArchitectureOverview({
  dataset,
  onOpenGraph,
  onOpenTrace,
  onInspectNode,
  onInspect,
  onFilterLayerJump,
}: ArchitectureOverviewProps) {
  const summary = useMemo(() => buildArchitectureSummary(dataset), [dataset]);
  const coverage = useMemo(() => buildCoverageReport(dataset), [dataset]);
  const languageInventory = useMemo(
    () => buildLanguageInventory(sourcePathsForDataset(dataset)),
    [dataset],
  );
  const [selectedGroupId, setSelectedGroupId] = useState<ArchitectureGroupId | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);

  const selectedGroup = summary.groups.find((group) => group.definition.id === selectedGroupId);
  const selectedConnection = summary.connections.find((item) => item.id === selectedConnectionId);

  const flowNodes = useMemo<GroupFlowNode[]>(
    () =>
      summary.groups.map((group) => ({
        id: group.definition.id,
        type: "architecture-group",
        position: groupPosition(group.definition.id),
        draggable: false,
        connectable: false,
        selectable: false,
        data: {
          group,
          selected: selectedConnection === undefined && selectedGroup?.definition.id === group.definition.id,
          onSelect: () => {
            setSelectedConnectionId(null);
            setSelectedGroupId(group.definition.id);
          },
        },
      })),
    [summary.groups, selectedConnection, selectedGroup?.definition.id],
  );

  const flowEdges = useMemo<GroupFlowEdge[]>(
    () =>
      summary.connections.map((connection) => {
        const color = groupColor(connection);
        return {
          id: connection.id,
          source: connection.sourceGroupId,
          target: connection.targetGroupId,
          type: "smoothstep",
          animated: connection.statusCounts.confirmed > 0 && connection.statusCounts.candidate === 0 &&
            connection.statusCounts.ambiguous === 0,
          label: connectionLabel(connection),
          labelShowBg: true,
          labelBgStyle: { fill: "#10191d", fillOpacity: 0.96 },
          labelStyle: { fill: "#e5f1ee", fontSize: 11, fontWeight: 600 },
          style: {
            stroke: color,
            strokeWidth: 2,
            strokeDasharray: connection.statusCounts.candidate + connection.statusCounts.ambiguous > 0 ? "7 5" : undefined,
          },
          markerEnd: { type: MarkerType.ArrowClosed, color },
          data: { connection },
        };
      }),
    [summary.connections],
  );

  const selectedGroupConnections = selectedGroup
    ? summary.connections.filter(
        (connection) =>
          connection.sourceGroupId === selectedGroup.definition.id ||
          connection.targetGroupId === selectedGroup.definition.id,
      )
    : [];

  const openConnection = (connection: ArchitectureConnection) => {
    setSelectedGroupId(null);
    setSelectedConnectionId(connection.id);
  };

  const openIssue = (item: (typeof coverage.issues)[number]) => {
    const associated = item.associatedGraphItem;
    if (!associated) return;
    if (associated.kind === "node") onInspectNode(associated.id);
    else onInspect(associated.id);
  };

  const totalFindings = coverage.issues.length + dataset.result.unresolved.length;

  return (
    <section className="cs-architecture-overview" data-testid="snapshot-overview" aria-label="Repository architecture overview">
      <header className="cs-architecture-overview-heading">
        <div>
          <span className="cs-architecture-overview-kicker">EVIDENCE-BACKED SYSTEM MAP</span>
          <h2>How this repository fits together</h2>
          <p>Every connection shown below comes from a relationship the analyzer found in this snapshot.</p>
        </div>
        <div className="cs-architecture-overview-actions">
          <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={onOpenTrace}>
            <ExplorerIcon name="trace" size={14} />
            Request trace
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-primary cs-small"
            onClick={onOpenGraph}
            data-testid="expand-architecture-btn"
          >
            Explore detailed graph <ExplorerIcon name="arrow" size={14} />
          </button>
        </div>
      </header>

      <div className="cs-architecture-overview-stats" aria-label="Architecture summary">
        <div>
          <span>Elements mapped</span>
          <strong data-testid="architecture-summary-node-count">{dataset.result.nodes.length}</strong>
        </div>
        <div>
          <span>Confirmed links</span>
          <strong className="is-confirmed">{coverage.totals.resolvedEdges}</strong>
        </div>
        <div>
          <span>Needs review</span>
          <strong className={totalFindings > 0 ? "is-warning" : ""}>{totalFindings}</strong>
        </div>
        <div>
          <span>Revision</span>
          <strong className="cs-architecture-revision">{dataset.repository.commitSha.slice(0, 7)}</strong>
        </div>
      </div>

      <div className="cs-architecture-map-wrap">
        <div className="cs-architecture-map-label">
          <span>Repository architecture</span>
          <span>Click a layer or connection to inspect its evidence</span>
        </div>
        {summary.connections.length === 0 ? (
          <div className="cs-architecture-empty" role="status">
            <strong>No cross-layer connections were confirmed in this snapshot.</strong>
            <span>Individual analyzer results and coverage findings are still available in the detailed graph and Coverage view.</span>
          </div>
        ) : null}
        <div className="cs-architecture-map" data-testid="architecture-summary-map">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={groupNodeTypes}
            fitView
            fitViewOptions={{ padding: 0.18, minZoom: 0.6, maxZoom: 1.1 }}
            minZoom={0.45}
            maxZoom={1.4}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            deleteKeyCode={null}
            panOnDrag
            zoomOnScroll
            onNodeClick={(_event, node) => {
              const groupId = node.id as ArchitectureGroupId;
              setSelectedConnectionId(null);
              setSelectedGroupId(groupId);
            }}
            onEdgeClick={(_event, edge) => {
              setSelectedGroupId(null);
              setSelectedConnectionId(edge.id);
            }}
          >
            <Background gap={24} size={1} color="#29383c" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <div className="cs-architecture-legend" aria-label="Connection evidence legend">
          <span><i className="is-confirmed" />Confirmed</span>
          <span><i className="is-candidate" />Candidate</span>
          <span><i className="is-ambiguous" />Ambiguous</span>
          <span className="cs-architecture-legend-note">No external integrations are inferred unless the analyzer produces source-backed nodes and links.</span>
        </div>
      </div>

      {languageInventory.length > 0 ? (
        <section className="cs-language-inventory" aria-labelledby="language-inventory-heading" data-testid="language-inventory">
          <div className="cs-language-inventory-heading">
            <div>
              <span className="cs-architecture-overview-kicker">REPOSITORY INVENTORY</span>
              <h3 id="language-inventory-heading">Languages & project files</h3>
              <p>
                {dataset.files
                  ? "Detected from retained source files. Expand a language to see paths."
                  : "This report contains only graph source references, not a complete file inventory."}
              </p>
            </div>
            <span>{sourcePathsForDataset(dataset).length} indexed paths</span>
          </div>
          <div className="cs-language-inventory-list">
            {languageInventory.map((entry) => (
              <details key={entry.language} className="cs-language-inventory-item">
                <summary>
                  <strong>{entry.language}</strong>
                  <span>{entry.files.length} {entry.files.length === 1 ? "file" : "files"}</span>
                  <em className={`is-${entry.mode}`}>
                    {entry.mode === "trace-capable"
                      ? "Some request-flow patterns supported"
                      : entry.mode === "project-config"
                        ? "Project configuration"
                        : "Inventory only · relationship tracing not supported"}
                  </em>
                </summary>
                <ul>
                  {entry.files.map((path) => <li key={path}><code>{path}</code></li>)}
                </ul>
              </details>
            ))}
          </div>
        </section>
      ) : null}

      {selectedConnection ? (
        <section className="cs-architecture-details" aria-label="Selected connection details" data-testid="architecture-connection-details">
          <div className="cs-architecture-details-heading">
            <div>
              <span className="cs-architecture-overview-kicker">ANALYZER CONNECTION</span>
              <h3>
                {ARCHITECTURE_GROUP_DEFINITIONS.find((item) => item.id === selectedConnection.sourceGroupId)?.label}
                <span aria-hidden="true"> → </span>
                {ARCHITECTURE_GROUP_DEFINITIONS.find((item) => item.id === selectedConnection.targetGroupId)?.label}
              </h3>
            </div>
            <button type="button" className="cs-link-btn" onClick={() => setSelectedConnectionId(null)}>
              Back to layer details
            </button>
          </div>
          <ul className="cs-architecture-connection-list">
            {selectedConnection.edges.map((edge) => {
              const source = dataset.indexes.nodesById.get(edge.sourceId);
              const target = dataset.indexes.nodesById.get(edge.targetId);
              const status = edge.resolution === "resolved"
                ? "confirmed"
                : edge.candidateReason
                  ? "ambiguous"
                  : "candidate";
              return (
                <li key={edge.id}>
                  <div>
                    <span className={`cs-architecture-status is-${status}`}>{status}</span>
                    <strong>{source?.label ?? "Source"} <span aria-hidden="true">→</span> {target?.label ?? "Target"}</strong>
                    <p>{edge.relationship} · {edge.explanation}</p>
                  </div>
                  <button type="button" className="cs-link-btn" onClick={() => onInspect(edge.id)}>
                    Inspect source evidence <ExplorerIcon name="arrow" size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : selectedGroup ? (
        <section className="cs-architecture-details" aria-label={`${selectedGroup.definition.label} details`} data-testid="architecture-component-details">
          <div className="cs-architecture-details-heading">
            <div>
              <span className="cs-architecture-overview-kicker">SELECTED SYSTEM LAYER</span>
              <h3>{selectedGroup.definition.label}</h3>
              <p>{selectedGroup.definition.description}</p>
            </div>
            <span className="cs-architecture-detail-count">
              {selectedGroup.nodes.length} analyzed · {selectedGroup.issues.length + selectedGroup.unresolved.length} findings
            </span>
          </div>

          <div className="cs-architecture-dependencies">
            <h4>Observed dependencies</h4>
            {selectedGroupConnections.length === 0 && selectedGroup.internalConnectionCount === 0 ? (
              <p className="cs-architecture-muted">No connections involving this layer were recorded.</p>
            ) : (
              <ul>
                {selectedGroupConnections.map((connection) => {
                  const outgoing = connection.sourceGroupId === selectedGroup.definition.id;
                  const otherId = outgoing ? connection.targetGroupId : connection.sourceGroupId;
                  const other = summary.groups.find((group) => group.definition.id === otherId);
                  return (
                    <li key={connection.id}>
                      <span className={outgoing ? "is-outgoing" : "is-incoming"} aria-hidden="true">
                        {outgoing ? "→" : "←"}
                      </span>
                      <strong>{outgoing ? "Depends on" : "Receives from"} {other?.definition.label ?? "another layer"}</strong>
                      <span>{connectionLabel(connection)}</span>
                      <button type="button" className="cs-link-btn" onClick={() => openConnection(connection)}>
                        Inspect {connection.edges.length} link{connection.edges.length === 1 ? "" : "s"}
                      </button>
                    </li>
                  );
                })}
                {selectedGroup.internalConnectionCount > 0 ? (
                  <li>
                    <span aria-hidden="true">↔</span>
                    <strong>Within this layer</strong>
                    <span>{selectedGroup.internalConnectionCount} analyzer-recorded relationship{selectedGroup.internalConnectionCount === 1 ? "" : "s"}</span>
                  </li>
                ) : null}
              </ul>
            )}
          </div>

          {selectedGroup.issues.length > 0 || selectedGroup.unresolved.length > 0 ? (
            <div className="cs-architecture-findings">
              <h4>Analyzer findings</h4>
              {selectedGroup.issues.map((item) => {
                const context = issueContext(item.issue.status);
                const descriptor = COVERAGE_STATUS_DESCRIPTORS[item.issue.status];
                const coverageItem = coverage.issues.find((entry) => entry.index === item.index);
                return (
                  <article className={`cs-architecture-finding is-${item.issue.status}`} key={`issue-${item.index}`}>
                    <div className="cs-architecture-finding-title">
                      <span className={`cs-architecture-status is-${item.issue.status}`}>{item.issue.status}</span>
                      <span>{item.issue.layer} · {descriptor.title}</span>
                    </div>
                    <p>{item.issue.reason}</p>
                    <div className="cs-architecture-finding-context">
                      <span><strong>Why it matters</strong>{context.why}</span>
                      <span><strong>Suggested next step · not an analyzer finding</strong>{context.nextStep}</span>
                    </div>
                    <SourceReferenceList
                      repository={dataset.repository}
                      items={item.issue.evidence.map((reference) => ({ reference }))}
                      emptyMessage="No source evidence was attached to this finding."
                    />
                    {coverageItem?.associatedGraphItem ? (
                      <button type="button" className="cs-link-btn" onClick={() => openIssue(coverageItem)}>
                        Open associated graph item <ExplorerIcon name="arrow" size={13} />
                      </button>
                    ) : null}
                  </article>
                );
              })}
              {selectedGroup.unresolved.map((item, index) => (
                <article className="cs-architecture-finding is-unresolved" key={`unresolved-${index}`}>
                  <div className="cs-architecture-finding-title">
                    <span className="cs-architecture-status is-unresolved">unresolved</span>
                    <span>{item.relationship}</span>
                  </div>
                  <p>{item.explanation}</p>
                  <div className="cs-architecture-finding-context">
                    <span><strong>Why it matters</strong>The analyzer could not establish this destination, so it is not counted as a confirmed dependency.</span>
                    <span><strong>Suggested next step · not an analyzer finding</strong>Review the cited source and check values or runtime configuration that static analysis cannot resolve.</span>
                  </div>
                  <SourceReferenceList
                    repository={dataset.repository}
                    items={item.evidence.map((reference) => ({ reference }))}
                  />
                </article>
              ))}
            </div>
          ) : (
            <p className="cs-architecture-no-findings">No analyzer findings are associated with this layer in the current snapshot.</p>
          )}

          <details className="cs-architecture-technical" data-testid="architecture-technical-details">
            <summary>
              Technical details <span>{selectedGroup.nodes.length} indexed element{selectedGroup.nodes.length === 1 ? "" : "s"}</span>
            </summary>
            {selectedGroup.nodes.length === 0 ? (
              <p className="cs-architecture-muted">No {selectedGroup.definition.label.toLowerCase()} elements were discovered in this snapshot.</p>
            ) : (
              <ul>
                {selectedGroup.nodes.map((node) => (
                  <li key={node.id}>
                    <button type="button" className="cs-link-btn" onClick={() => onInspectNode(node.id)}>
                      {technicalLabel(node)}
                    </button>
                    <span>{LAYER_META_BY_KIND[node.kind].label}</span>
                  </li>
                ))}
              </ul>
            )}
          </details>

          <div className="cs-architecture-layer-jumps">
            {([...new Set(selectedGroup.nodes.map((node) => node.kind))] as NodeLayerKind[]).map((kind) => (
              <button type="button" className="cs-link-btn" key={kind} onClick={() => onFilterLayerJump(kind)}>
                Open {LAYER_META_BY_KIND[kind].pluralLabel.toLowerCase()} in detailed graph
                <ExplorerIcon name="arrow" size={13} />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="cs-architecture-details cs-architecture-details--prompt" aria-label="Select architecture details">
          <span className="cs-architecture-overview-kicker">PROGRESSIVE DETAILS</span>
          <p>Select a system layer or connection to inspect its observed responsibilities, dependencies, and findings.</p>
        </section>
      )}

      <p className="cs-architecture-footnote">
        This is a static snapshot at commit <code>{dataset.repository.commitSha.slice(0, 12)}</code>. An empty layer means no matching nodes were discovered; it does not prove the runtime system lacks that capability.
        {summary.unassociatedIssueCount > 0
          ? ` ${summary.unassociatedIssueCount} finding${summary.unassociatedIssueCount === 1 ? "" : "s"} could not be tied to a specific graph layer; see Coverage.`
          : ""}
      </p>
    </section>
  );
}
