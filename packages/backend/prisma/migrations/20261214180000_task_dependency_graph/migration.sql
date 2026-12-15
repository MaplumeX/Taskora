-- Dependency Graph Canvas（ADR 2026-12-14-task-dependency-graph-canvas）：ProjectViewMode 扩展 GRAPH，Task 增加 graphPosition JSON 文本列。
ALTER TYPE "ProjectViewMode" ADD VALUE 'GRAPH';
ALTER TABLE "Task" ADD COLUMN "graphPosition" TEXT;
