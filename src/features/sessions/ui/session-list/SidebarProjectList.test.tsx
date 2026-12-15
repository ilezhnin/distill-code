import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type {
  ChatSession,
  ChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import type { ProjectInfo } from "@/features/projects/api/projects";
import { selectSidebarSessions } from "@/features/sessions/capabilities/SessionListCapability";
import { SidebarProjectList } from "./SidebarProjectList";
import { SidebarProjectSection } from "./SidebarProjectSection";

vi.mock("./SidebarProjectSection", () => ({
  SidebarProjectSection: vi.fn(() => null),
}));

it("updates only affected projects while keeping nested activity and actions current", () => {
  const projects: ProjectInfo[] = ["one", "two", "three"].map((id, order) => ({
    id,
    order,
    name: id,
    path: "",
    description: "",
    prompt: "",
    icon: "",
    color: "blue",
    projectWorkspaces: [],
    workingDirs: [],
    useWorktrees: false,
    archivedAt: null,
  }));
  const toggleProject = vi.fn();
  const select = vi.fn();
  const row = (id: string) => ({ id, title: id, updatedAt: "2026-01-01" });
  const list = (active: string, running = false) => (
    <SidebarProjectList
      projects={projects}
      expandedProjects={{ one: true, two: true, three: true }}
      toggleProject={toggleProject}
      collapsed={false}
      showChatIcons
      activeSessionId={active}
      onRangeSelect={(id) => select(active, id)}
      projectSessionsByProject={{
        one: [row("first")],
        two: [row("second")],
        three: [
          {
            ...row("root"),
            children: [{ ...row("child"), isRunning: running }],
          },
        ],
      }}
    />
  );
  const section = vi.mocked(SidebarProjectSection);
  const view = render(list("first"));
  const third = section.mock.calls[2][0];
  const rendered = () => section.mock.calls.map(([p]) => p.project.id);
  section.mockClear();
  view.rerender(list("second"));
  expect(rendered()).toEqual(["one", "two"]);
  third.onRangeSelect?.("child");
  expect(select).toHaveBeenCalledWith("second", "child");
  section.mockClear();
  view.rerender(list("child"));
  expect(rendered()).toEqual(["two", "three"]);
  section.mockClear();
  view.rerender(list("child", true));
  expect(rendered()).toEqual(["three"]);
});

it("keeps sidebar session list referentially stable across worker subtitle updates", () => {
  const baseSessions: ChatSession[] = [
    {
      id: "s-1",
      title: "First chat",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      messageCount: 2,
      subtitle: "initial",
    },
    {
      id: "s-2",
      title: "Worker chat",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      messageCount: 1,
      subtitle: "step 1",
    },
  ];
  const first = selectSidebarSessions({
    sessions: baseSessions,
  } as ChatSessionStore);
  const withSubtitleChange = [
    baseSessions[0],
    { ...baseSessions[1], subtitle: "streaming token 42", activeRunId: "r-1" },
  ];
  expect(
    selectSidebarSessions({
      sessions: withSubtitleChange,
    } as ChatSessionStore),
  ).toBe(first);

  const withTitleChange = [
    baseSessions[0],
    { ...withSubtitleChange[1], title: "Renamed worker chat" },
  ];
  expect(
    selectSidebarSessions({
      sessions: withTitleChange,
    } as ChatSessionStore),
  ).toBe(withTitleChange);
});
