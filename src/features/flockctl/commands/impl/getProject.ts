import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const getProjectSchema = z
  .object({
    project_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Id of the project to read."),
  })
  .strict();

interface GetProjectResult {
  project_id: string;
  name: string;
  description: string;
  instructions: string;
  working_dirs: string[];
  workspaces: Array<{
    path: string;
    startup_mode:
      | "none"
      | "branch"
      | "worktree"
      | "ask-worktree"
      | "auto-worktree";
  }>;
  archived: boolean;
  session_count: number;
}

export const getProjectCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "Read one project's details",
  description:
    "Read one project's details (instructions, working directories, per-workspace startup modes, session count); " +
    "does not change anything on screen.",
  helpFooter: `Example:
  flockctl project get --project-id <project-id> --json

Result:
  {"project_id": "...", "name": "...", "description": "...",
   "instructions": "...", "working_dirs": ["..."], "workspaces": [
     {"path": "...", "startup_mode": "worktree"}
   ], "archived": false, "session_count": 4}`,
  schema: getProjectSchema,
  execute: async (args): Promise<GetProjectResult> => {
    const [
      { useChatSessionStore },
      { findProjectOrThrow },
      { loadAllSessionsForFlockctl },
    ] = await Promise.all([
      import("@/features/chat/stores/chatSessionStore"),
      import("../runtime/projects"),
      import("../runtime/sessions"),
    ]);
    const [project] = await Promise.all([
      findProjectOrThrow(args.project_id),
      loadAllSessionsForFlockctl(),
    ]);
    const sessions = useChatSessionStore.getState().sessions;
    const sessionCount = sessions.filter(
      (session) => session.projectId === project.id && !session.archivedAt,
    ).length;
    return {
      project_id: project.id,
      name: project.name,
      description: project.description,
      instructions: project.prompt,
      working_dirs: project.workingDirs,
      workspaces: project.projectWorkspaces.map((workspace) => ({
        path: workspace.path,
        startup_mode: workspace.startupMode,
      })),
      archived: project.archivedAt != null,
      session_count: sessionCount,
    };
  },
});
