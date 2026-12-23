import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import { TrelloConnection } from "../TrelloConnection";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const native = vi.mocked(invoke);

function renderConnection() {
  const client = new QueryClient();
  return renderWithProviders(
    <QueryClientProvider client={client}>
      <TrelloConnection />
    </QueryClientProvider>,
  );
}

describe("Trello connection", () => {
  beforeEach(() => {
    native.mockReset();
  });

  it("connects and disconnects through native commands", async () => {
    const user = userEvent.setup();
    native
      .mockResolvedValueOnce({ connected: false })
      .mockResolvedValueOnce({ connected: true })
      .mockResolvedValueOnce({ connected: false });
    renderConnection();
    await screen.findByText("Disconnected");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    const dialog = within(
      screen.getByRole("dialog", { name: "Connect Trello" }),
    );
    const key = dialog.getByLabelText("API key");
    const token = dialog.getByLabelText("API token");
    expect(key).toHaveAttribute("type", "password");
    expect(token).toHaveAttribute("type", "password");
    await user.type(key, "example-key");
    await user.type(token, "example-token");
    await user.click(dialog.getByRole("button", { name: "Connect" }));
    expect(native).toHaveBeenCalledWith("trello_connect", {
      apiKey: "example-key",
      token: "example-token",
    });

    await screen.findByText("Connected");
    expect(screen.queryByLabelText("API token")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(native).toHaveBeenCalledWith("trello_disconnect");
    expect(await screen.findByText("Disconnected")).toBeInTheDocument();
  });

  it("keeps a failed connection in the dialog without exposing IPC errors", async () => {
    const user = userEvent.setup();
    native
      .mockResolvedValueOnce({ connected: false })
      .mockRejectedValueOnce("invalidCredentials")
      .mockRejectedValueOnce("internal response containing example-token");
    renderConnection();
    await screen.findByText("Disconnected");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("API key"), "example-key");
    await user.type(dialog.getByLabelText("API token"), "example-token");
    await user.click(dialog.getByRole("button", { name: "Connect" }));
    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent("Trello rejected the API key or token.");
    await user.click(dialog.getByRole("button", { name: "Connect" }));
    expect(
      await dialog.findByText(/Could not connect to Trello/),
    ).toBeInTheDocument();
    expect(dialog.getByRole("alert")).not.toHaveTextContent("example-token");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("API token")).not.toBeInTheDocument();
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
  });

  it("reconnects by replacing credentials when the saved connection cannot be read", async () => {
    const user = userEvent.setup();
    native
      .mockRejectedValueOnce("storage")
      .mockResolvedValueOnce({ connected: true });
    renderConnection();
    await screen.findByText("Status unavailable");
    await user.click(screen.getByRole("button", { name: "Reconnect" }));

    const dialog = within(
      screen.getByRole("dialog", { name: "Reconnect Trello" }),
    );
    await user.type(dialog.getByLabelText("API key"), "example-key");
    await user.type(dialog.getByLabelText("API token"), "replacement-token");
    await user.click(dialog.getByRole("button", { name: "Reconnect" }));
    expect(native).toHaveBeenCalledWith("trello_connect", {
      apiKey: "example-key",
      token: "replacement-token",
    });
    expect(await screen.findByText("Connected")).toBeInTheDocument();
  });

  it("can retry reading the status and disconnect when reading still fails", async () => {
    const user = userEvent.setup();
    native
      .mockRejectedValueOnce("storage")
      .mockRejectedValueOnce("storage")
      .mockResolvedValueOnce({ connected: false });
    renderConnection();
    await screen.findByText("Status unavailable");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(native).toHaveBeenNthCalledWith(2, "trello_connection");
    const disconnect = await screen.findByRole("button", {
      name: "Disconnect",
    });
    await waitFor(() => expect(disconnect).toBeEnabled());
    await user.click(disconnect);
    expect(native).toHaveBeenCalledWith("trello_disconnect");
    expect(await screen.findByText("Disconnected")).toBeInTheDocument();
  });
});
