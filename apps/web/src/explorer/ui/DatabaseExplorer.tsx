"use client";

import { useMemo, useState } from "react";
import type { GraphNode } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import { ExplorerIcon } from "./ExplorerIcon";

type PrismaModelNode = Extract<GraphNode, { kind: "prisma-model" }>;

export function DatabaseExplorer({
  dataset,
  onInspectNode,
}: {
  readonly dataset: ExplorerDataset;
  readonly onInspectNode: (nodeId: string) => void;
}) {
  const models = useMemo(
    () => dataset.result.nodes.filter((node): node is PrismaModelNode => node.kind === "prisma-model")
      .sort((left, right) => left.modelName.localeCompare(right.modelName)),
    [dataset],
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const visibleModels = models.filter((model) =>
    `${model.modelName} ${model.mappedTable ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedModel = visibleModels.find((model) => model.id === selectedId) ?? visibleModels[0] ?? null;
  const fieldCount = models.reduce((total, model) => total + (model.schemaFields?.length ?? 0), 0);

  if (models.length === 0) {
    return (
      <section className="cs-database-empty" aria-labelledby="database-title">
        <ExplorerIcon name="database" size={24} />
        <h1 id="database-title">Database schema</h1>
        <p>No supported Prisma models were found in this repository snapshot.</p>
        <p>CodeScope currently reads one PostgreSQL Prisma schema file.</p>
      </section>
    );
  }

  return (
    <div className="cs-database-workspace">
      <header className="cs-database-heading">
        <div>
          <span className="cs-eyebrow">INVESTIGATE / SCHEMA</span>
          <h1 id="database-title">Database schema</h1>
          <p>Prisma models and relationships detected in the pinned repository snapshot.</p>
        </div>
        <div className="cs-database-stats" aria-label="Schema summary">
          <span><strong>{models.length}</strong> models</span>
          <span><strong>{fieldCount}</strong> fields</span>
        </div>
      </header>

      <div className="cs-database-layout">
        <aside className="cs-database-list" aria-label="Database models">
          <label className="cs-database-search">
            <ExplorerIcon name="search" size={14} />
            <input
              type="search"
              aria-label="Filter database models"
              placeholder="Filter models…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="cs-database-model-list">
            {visibleModels.map((model) => (
              <button
                type="button"
                key={model.id}
                className={`cs-database-model ${selectedModel?.id === model.id ? "is-selected" : ""}`}
                aria-pressed={selectedModel?.id === model.id}
                onClick={() => setSelectedId(model.id)}
              >
                <span className="cs-database-model-icon"><ExplorerIcon name="database" size={15} /></span>
                <span className="cs-database-model-copy">
                  <strong>{model.modelName}</strong>
                  <small>{model.mappedTable ? `table: ${model.mappedTable}` : model.source.path}</small>
                </span>
                <span className="cs-database-field-count">{model.schemaFields?.length ?? "—"}</span>
              </button>
            ))}
            {visibleModels.length === 0 ? <p className="cs-database-no-results">No matching models.</p> : null}
          </div>
        </aside>

        {selectedModel ? (
          <section className="cs-database-details" aria-label={`${selectedModel.modelName} schema details`}>
            <header className="cs-database-table-heading">
              <div>
                <span className="cs-eyebrow">MODEL</span>
                <h2>{selectedModel.modelName}</h2>
                <p>
                  {selectedModel.mappedTable ? `Mapped table: ${selectedModel.mappedTable}` : "Default table mapping"}
                  <span className="cs-database-source"> · {selectedModel.source.path}:{selectedModel.source.range.start.line}</span>
                </p>
              </div>
              <button
                type="button"
                className="cs-btn cs-btn-secondary cs-small"
                onClick={() => onInspectNode(selectedModel.id)}
              >
                <ExplorerIcon name="inspector" size={14} />
                Inspect in graph
              </button>
            </header>

            {selectedModel.schemaFields === undefined ? (
              <div className="cs-database-notice" role="status">
                This report contains model names only. Re-run analysis with a current CodeScope version to include parsed fields.
              </div>
            ) : selectedModel.schemaFields.length === 0 ? (
              <div className="cs-database-notice" role="status">No supported fields were parsed for this model.</div>
            ) : (
              <div className="cs-database-field-table-wrap">
                <table className="cs-database-field-table">
                  <thead>
                    <tr><th>Field</th><th>Declared type</th><th>Properties</th></tr>
                  </thead>
                  <tbody>
                    {selectedModel.schemaFields.map((field) => (
                      <tr key={`${field.name}:${field.source.range.start.offset}`} className={field.ignored ? "is-ignored" : ""}>
                        <th scope="row">
                          <code>{field.name}</code>
                          <small>{field.source.path}:{field.source.range.start.line}</small>
                        </th>
                        <td>
                          <code>{field.type}{field.list ? "[]" : ""}{field.optional ? "?" : ""}</code>
                          {field.relationModel ? (
                            <button
                              type="button"
                              className="cs-database-relation-link"
                              onClick={() => {
                                const target = models.find((model) => model.modelName === field.relationModel);
                                if (target) {
                                  setQuery("");
                                  setSelectedId(target.id);
                                }
                              }}
                            >
                              <ExplorerIcon name="link" size={12} />
                              {field.relationModel}
                            </button>
                          ) : null}
                        </td>
                        <td>
                          {field.isId ? <span className="cs-database-badge is-key">Primary key</span> : null}
                          {field.isUnique ? <span className="cs-database-badge">Unique</span> : null}
                          {field.isRelation ? <span className="cs-database-badge is-relation">Relation</span> : null}
                          {field.ignored ? <span className="cs-database-badge is-muted">Ignored</span> : null}
                          {!field.isId && !field.isUnique && !field.isRelation && !field.ignored ? <span className="cs-database-muted">—</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="cs-database-footnote">
                  Field metadata is static schema evidence; it does not confirm that migrations or a live database match this snapshot.
                </p>
              </div>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
