-- Board View（ADR 2026-12-14-project-board-view）：Project 增加视图模式字段（默认 LIST）。
CREATE TYPE "ProjectViewMode" AS ENUM ('LIST', 'BOARD');
ALTER TABLE "Project" ADD COLUMN "viewMode" "ProjectViewMode" NOT NULL DEFAULT 'LIST';
